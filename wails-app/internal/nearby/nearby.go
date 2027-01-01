// Package nearby connects two copies of the desktop app on the same network.
//
// A host announces its game with small multicast and broadcast packets that stay
// on the local network (some Wi-Fi networks pass one but not the other). A guest lists those announcements by nickname and asks to join; nothing
// is shared until the host accepts. The two then talk over TLS. Both screens show
// a number derived from that TLS session and a random value from each side, so the
// players can check that nobody is in between them. The host commits to its value
// before it sees the guest's, so neither end (and nobody in the middle) can keep
// trying until the numbers come out the way they want.
//
// Addresses stay in this package: the frontend only ever sees ids and nicknames.
package nearby

import (
	"bufio"
	"crypto/ed25519"
	"crypto/rand"
	"crypto/sha256"
	"crypto/tls"
	"crypto/x509"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"math/big"
	"net"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode"

	"golang.org/x/net/ipv4"
)

const (
	maxLine     = 4096
	maxQueued   = 200
	maxGames    = 40
	maxKnocking = 4
	// Someone hunting for a matching number has to drop a request once they've
	// seen it, so hosting stops after this many requests are abandoned.
	maxAbandoned = 3

	protocol  = 2 // apps with different versions don't see each other
	nonceSize = 16

	beaconEvery = time.Second
	gameExpires = 4 * time.Second
)

// Timeouts are variables so tests can shorten them.
var (
	handshakeTimeout = 10 * time.Second
	answerTimeout    = 60 * time.Second
)

var group = &net.UDPAddr{IP: net.IPv4(239, 255, 82, 71), Port: 47613}

var gameID = regexp.MustCompile(`^[a-z0-9-]{1,30}$`)

// Found is a game someone nearby is hosting.
type Found struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}

// State is what the frontend polls for.
type State struct {
	// idle, hosting, asking (host: someone wants in), browsing,
	// joining (guest: waiting for the host), connected or closed
	Status   string   `json:"status"`
	Peer     string   `json:"peer"`
	Code     string   `json:"code"`
	Games    []Found  `json:"games"`
	Messages []string `json:"messages"`
	Error    string   `json:"error"`
}

type seenGame struct {
	name string
	addr string
	at   time.Time
}

// session is everything belonging to one Host or Browse; Stop throws it away.
type session struct {
	done      chan struct{}
	closers   []func()
	status    string
	game      string
	name      string
	peer      string
	code      string
	err       string
	msgs      []string
	games     map[string]seenGame
	answer    chan bool
	conn      net.Conn
	knocking  int
	abandoned int
}

// Manager holds at most one session.
type Manager struct {
	mu sync.Mutex
	s  *session
}

// New returns an idle Manager. Nothing touches the network until Host or Browse.
func New() *Manager { return &Manager{} }

// Stop ends hosting, browsing or the connection.
func (m *Manager) Stop() {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.stopLocked()
}

func (m *Manager) stopLocked() {
	if m.s == nil {
		return
	}
	close(m.s.done)
	for _, c := range m.s.closers {
		c()
	}
	if m.s.conn != nil {
		m.s.conn.Close()
	}
	m.s = nil
}

func (m *Manager) begin(game, name, status string) (*session, error) {
	if !gameID.MatchString(game) {
		return nil, errors.New("unknown game")
	}
	m.stopLocked()
	m.s = &session{
		done: make(chan struct{}), status: status, game: game, name: CleanName(name),
		games: map[string]seenGame{},
	}
	return m.s, nil
}

// CleanName makes a nickname safe to show: short, one line, no invisible characters.
func CleanName(name string) string {
	name = strings.Map(func(r rune) rune {
		if !unicode.IsPrint(r) {
			return -1
		}
		return r
	}, name)
	if r := []rune(strings.TrimSpace(name)); len(r) > 20 {
		name = string(r[:20])
	}
	if name = strings.TrimSpace(name); name == "" {
		return "Player"
	}
	return name
}

type beacon struct {
	V    int    `json:"rg"`
	ID   string `json:"id"`
	Game string `json:"game"`
	Name string `json:"name"`
	Port int    `json:"port"`
}

// The join goes: guest "join", host "commit", guest "nonce", host "reveal",
// then "ok", "no" or "busy" once the host has chosen.
type hello struct {
	T     string `json:"t"`
	Game  string `json:"game,omitempty"`
	Name  string `json:"name,omitempty"`
	Value string `json:"v,omitempty"`
}

// Host starts listening and announcing.
func (m *Manager) Host(game, name string) error {
	cert, err := newCert()
	if err != nil {
		return err
	}
	ln, err := tls.Listen("tcp4", ":0", &tls.Config{Certificates: []tls.Certificate{cert}, MinVersion: tls.VersionTLS13})
	if err != nil {
		return fmt.Errorf("could not open a connection: %w", err)
	}
	out, err := net.ListenUDP("udp4", nil)
	if err != nil {
		ln.Close()
		return fmt.Errorf("could not announce the game: %w", err)
	}

	m.mu.Lock()
	defer m.mu.Unlock()
	s, err := m.begin(game, name, "hosting")
	if err != nil {
		ln.Close()
		out.Close()
		return err
	}
	s.closers = append(s.closers, func() { ln.Close() }, func() { out.Close() })
	raw := make([]byte, 8)
	rand.Read(raw)
	b, _ := json.Marshal(beacon{V: protocol, ID: hex.EncodeToString(raw), Game: game, Name: s.name, Port: ln.Addr().(*net.TCPAddr).Port})
	go m.announce(s, out, b)
	go m.listen(s, ln)
	return nil
}

func (m *Manager) announce(s *session, out *net.UDPConn, packet []byte) {
	p := ipv4.NewPacketConn(out)
	_ = p.SetMulticastLoopback(true)
	tick := time.NewTicker(beaconEvery)
	defer tick.Stop()
	failed := 0
	for {
		m.mu.Lock()
		open := m.s == s && s.status == "hosting"
		m.mu.Unlock()
		if open {
			tried, sent := 0, 0
			for _, ifc := range multicastInterfaces() {
				var errs []error
				if p.SetMulticastInterface(&ifc) == nil {
					_, err := out.WriteToUDP(packet, group)
					errs = append(errs, err)
				}
				for _, to := range broadcastAddrs(ifc) {
					_, err := out.WriteToUDP(packet, &net.UDPAddr{IP: to, Port: group.Port})
					errs = append(errs, err)
				}
				if ifc.Flags&net.FlagLoopback != 0 {
					continue // always works, so it says nothing about the network
				}
				for _, err := range errs {
					tried++
					if err == nil {
						sent++
					}
				}
			}
			// a few seconds in a row, so a network that is just waking up isn't reported
			if tried > 0 && sent == 0 {
				failed++
			} else {
				failed = 0
			}
			m.mu.Lock()
			if m.s == s && s.status == "hosting" {
				s.err = ""
				if failed >= 3 {
					s.err = blocked
				}
			}
			m.mu.Unlock()
		}
		select {
		case <-s.done:
			return
		case <-tick.C:
		}
	}
}

const blocked = "This computer isn't letting the app announce your game. On a Mac, turn on Random Games " +
	"under System Settings → Privacy & Security → Local Network, then quit and reopen the app."

// broadcastAddrs gives the "everyone on this network" address of each IPv4
// network the interface is on.
func broadcastAddrs(ifc net.Interface) []net.IP {
	if ifc.Flags&net.FlagBroadcast == 0 {
		return nil
	}
	addrs, _ := ifc.Addrs()
	var out []net.IP
	for _, a := range addrs {
		if n, ok := a.(*net.IPNet); ok {
			if to := broadcastOf(n); to != nil {
				out = append(out, to)
			}
		}
	}
	return out
}

func broadcastOf(n *net.IPNet) net.IP {
	ip := n.IP.To4()
	if ip == nil || len(n.Mask) != net.IPv4len {
		return nil
	}
	to := make(net.IP, net.IPv4len)
	for i := range to {
		to[i] = ip[i] | ^n.Mask[i]
	}
	return to
}

func multicastInterfaces() []net.Interface {
	all, _ := net.Interfaces()
	var out []net.Interface
	for _, ifc := range all {
		if ifc.Flags&net.FlagUp != 0 && ifc.Flags&net.FlagMulticast != 0 {
			out = append(out, ifc)
		}
	}
	return out
}

func (m *Manager) listen(s *session, ln net.Listener) {
	for {
		c, err := ln.Accept()
		if err != nil {
			return
		}
		m.mu.Lock()
		ok := m.s == s && s.knocking < maxKnocking
		if ok {
			s.knocking++
		}
		m.mu.Unlock()
		if !ok {
			c.Close()
			continue
		}
		go func() {
			m.greet(s, c.(*tls.Conn))
			m.mu.Lock()
			s.knocking--
			m.mu.Unlock()
		}()
	}
}

// greet runs the host's side of one join request.
func (m *Manager) greet(s *session, c *tls.Conn) {
	keep := false
	defer func() {
		if !keep {
			c.Close()
		}
	}()
	c.SetDeadline(time.Now().Add(handshakeTimeout))
	if c.Handshake() != nil {
		return
	}
	lines := bufio.NewScanner(c)
	lines.Buffer(make([]byte, 512), maxLine)
	h, ok := readHello(lines)
	if !ok || h.T != "join" || h.Game != s.game {
		return
	}
	mine, err := newNonce()
	if err != nil {
		return
	}
	writeHello(c, hello{T: "commit", Value: commitment(mine)})
	theirs, ok := readHello(lines)
	if !ok || theirs.T != "nonce" || !isNonce(theirs.Value) {
		return
	}
	code, err := sessionCode(c, mine, theirs.Value)
	if err != nil {
		return
	}

	m.mu.Lock()
	if m.s != s || s.status != "hosting" {
		m.mu.Unlock()
		writeHello(c, hello{T: "busy"})
		return
	}
	answer := make(chan bool, 1)
	s.status, s.peer, s.code, s.answer = "asking", CleanName(h.Name), code, answer
	m.mu.Unlock()

	writeHello(c, hello{T: "reveal", Value: mine})
	c.SetDeadline(time.Time{})
	// The guest says nothing until accepted, so a finished read means they left.
	first := make(chan bool, 1)
	go func() { first <- lines.Scan() }()

	accepted, left := false, false
	select {
	case accepted = <-answer:
	case <-first:
		left = true
	case <-time.After(answerTimeout):
	case <-s.done:
		return
	}

	m.mu.Lock()
	if m.s != s {
		m.mu.Unlock()
		return
	}
	s.answer = nil
	if !accepted {
		s.status, s.peer, s.code = "hosting", "", ""
		if left {
			s.abandoned++
		}
		if s.abandoned >= maxAbandoned {
			s.status, s.err = "closed", "Hosting stopped: someone kept asking to join and leaving. Try again."
			for _, stop := range s.closers {
				stop()
			}
			s.closers = nil
		}
		m.mu.Unlock()
		writeHello(c, hello{T: "no"})
		return
	}
	name := s.name
	// one opponent at a time: stop listening and announcing
	for _, stop := range s.closers {
		stop()
	}
	s.closers = nil
	s.conn = c
	m.mu.Unlock()

	keep = true
	// "ok" goes out before the frontend can see the connection and start sending
	writeHello(c, hello{T: "ok", Name: name})
	m.mu.Lock()
	if m.s == s {
		s.status = "connected"
	}
	m.mu.Unlock()
	if <-first {
		m.queue(s, lines.Text())
		for lines.Scan() {
			m.queue(s, lines.Text())
		}
	}
	m.end(s, "Your friend left.")
}

// Browse starts listening for announcements of one game.
func (m *Manager) Browse(game string) error {
	in, err := net.ListenMulticastUDP("udp4", nil, group)
	if err != nil {
		return fmt.Errorf("could not search this network: %w", err)
	}
	p := ipv4.NewPacketConn(in)
	for _, ifc := range multicastInterfaces() {
		_ = p.JoinGroup(&ifc, group) // fails for the one already joined, which is fine
	}

	m.mu.Lock()
	defer m.mu.Unlock()
	s, err := m.begin(game, "", "browsing")
	if err != nil {
		in.Close()
		return err
	}
	s.closers = append(s.closers, func() { in.Close() })
	go func() {
		buf := make([]byte, 1024)
		for {
			n, from, err := in.ReadFromUDP(buf)
			if err != nil {
				return
			}
			m.heard(s, buf[:n], from.IP)
		}
	}()
	return nil
}

// heard records one announcement. The address comes from the packet itself, so an
// announcement cannot send a guest anywhere except back to its sender.
func (m *Manager) heard(s *session, packet []byte, from net.IP) {
	var b beacon
	if json.Unmarshal(packet, &b) != nil || b.V != protocol || b.Port < 1 || b.Port > 65535 || len(b.ID) != 16 {
		return
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.s != s || b.Game != s.game {
		return
	}
	if _, known := s.games[b.ID]; !known && len(s.games) >= maxGames {
		return
	}
	s.games[b.ID] = seenGame{name: CleanName(b.Name), addr: net.JoinHostPort(from.String(), strconv.Itoa(b.Port)), at: time.Now()}
}

// Join asks the host of a found game to let us in.
func (m *Manager) Join(id, name string) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	s := m.s
	if s == nil || s.status != "browsing" {
		return errors.New("search for games first")
	}
	g, ok := s.games[id]
	if !ok {
		return errors.New("that game is no longer there")
	}
	s.status, s.name, s.peer = "joining", CleanName(name), g.name
	for _, stop := range s.closers {
		stop()
	}
	s.closers = nil
	go m.dial(s, g.addr, s.name)
	return nil
}

func (m *Manager) dial(s *session, addr, name string) {
	// The host's certificate is made up on the spot, so there is no authority to check
	// it against; the matching number on both screens is the check instead.
	d := &net.Dialer{Timeout: handshakeTimeout}
	c, err := tls.DialWithDialer(d, "tcp4", addr, &tls.Config{InsecureSkipVerify: true, MinVersion: tls.VersionTLS13})
	if err != nil {
		m.end(s, "Couldn't reach that game. Some networks stop devices from talking to each other.")
		return
	}
	m.mu.Lock()
	if m.s != s {
		m.mu.Unlock()
		c.Close()
		return
	}
	s.conn = c
	m.mu.Unlock()

	c.SetReadDeadline(time.Now().Add(handshakeTimeout))
	writeHello(c, hello{T: "join", Game: s.game, Name: name})
	lines := bufio.NewScanner(c)
	lines.Buffer(make([]byte, 512), maxLine)
	commit, ok := readHello(lines)
	if !ok || commit.T != "commit" {
		m.end(s, "The host didn't answer. Check you both have the same version of the app.")
		return
	}
	mine, err := newNonce()
	if err != nil {
		m.end(s, "Couldn't join that game.")
		return
	}
	writeHello(c, hello{T: "nonce", Value: mine})
	h, ok := readHello(lines)
	if ok && h.T == "reveal" {
		if !isNonce(h.Value) || commitment(h.Value) != commit.Value {
			m.end(s, "The connection didn't check out, so it was closed.")
			return
		}
		code, err := sessionCode(c, h.Value, mine)
		if err != nil {
			m.end(s, "Couldn't join that game.")
			return
		}
		m.mu.Lock()
		if m.s == s {
			s.code = code
		}
		m.mu.Unlock()
		c.SetReadDeadline(time.Now().Add(answerTimeout + handshakeTimeout))
		h, ok = readHello(lines)
		if ok && h.T == "ok" && code == "" {
			ok = false
		}
	} else if ok && h.T == "ok" {
		ok = false // let in without ever showing a number
	}
	if !ok {
		m.end(s, "The host didn't answer.")
		return
	}
	switch h.T {
	case "ok":
	case "no":
		m.end(s, "The host didn't let you in.")
		return
	default:
		m.end(s, "That game is already taken.")
		return
	}
	c.SetReadDeadline(time.Time{})
	m.mu.Lock()
	if m.s == s {
		s.status, s.peer = "connected", CleanName(h.Name)
	}
	m.mu.Unlock()
	for lines.Scan() {
		m.queue(s, lines.Text())
	}
	m.end(s, "Your friend left.")
}

// Answer accepts or declines the person asking to join.
func (m *Manager) Answer(accept bool) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.s != nil && m.s.answer != nil {
		select {
		case m.s.answer <- accept:
		default:
		}
	}
}

// Send passes one line of text to the other player.
func (m *Manager) Send(msg string) error {
	if len(msg) >= maxLine || strings.ContainsAny(msg, "\r\n") {
		return errors.New("message not allowed")
	}
	m.mu.Lock()
	var c net.Conn
	if m.s != nil && m.s.status == "connected" {
		c = m.s.conn
	}
	m.mu.Unlock()
	if c == nil {
		return errors.New("not connected")
	}
	c.SetWriteDeadline(time.Now().Add(handshakeTimeout))
	_, err := c.Write([]byte(msg + "\n"))
	return err
}

// Poll reports where things stand and hands over any messages received.
func (m *Manager) Poll() State {
	m.mu.Lock()
	defer m.mu.Unlock()
	st := State{Status: "idle", Games: []Found{}, Messages: []string{}}
	s := m.s
	if s == nil {
		return st
	}
	st.Status, st.Peer, st.Code, st.Error = s.status, s.peer, s.code, s.err
	if s.status == "browsing" {
		for id, g := range s.games {
			if time.Since(g.at) > gameExpires {
				delete(s.games, id)
				continue
			}
			st.Games = append(st.Games, Found{ID: id, Name: g.name})
		}
		sort.Slice(st.Games, func(i, j int) bool {
			a, b := st.Games[i], st.Games[j]
			return a.Name < b.Name || (a.Name == b.Name && a.ID < b.ID)
		})
	}
	st.Messages = append(st.Messages, s.msgs...)
	s.msgs = nil
	return st
}

func (m *Manager) queue(s *session, line string) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.s != s {
		return
	}
	if len(s.msgs) >= maxQueued { // nothing legitimate sends this much
		s.conn.Close()
		return
	}
	s.msgs = append(s.msgs, line)
}

func (m *Manager) end(s *session, why string) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.s != s || s.status == "closed" {
		return
	}
	s.status, s.err = "closed", why
	if s.conn != nil {
		s.conn.Close()
	}
}

func readHello(lines *bufio.Scanner) (h hello, ok bool) {
	ok = lines.Scan() && json.Unmarshal(lines.Bytes(), &h) == nil
	return h, ok
}

func newNonce() (string, error) {
	b := make([]byte, nonceSize)
	_, err := rand.Read(b)
	return hex.EncodeToString(b), err
}

func isNonce(v string) bool {
	b, err := hex.DecodeString(v)
	return err == nil && len(b) == nonceSize
}

func commitment(nonce string) string {
	sum := sha256.Sum256([]byte(nonce))
	return hex.EncodeToString(sum[:])
}

func writeHello(c net.Conn, h hello) {
	b, _ := json.Marshal(h)
	c.SetWriteDeadline(time.Now().Add(handshakeTimeout))
	_, _ = c.Write(append(b, '\n'))
}

// sessionCode is the same four digits at both ends of one TLS session, and differs
// (but for a 1 in 10,000 chance) if someone is relaying between two sessions.
func sessionCode(c *tls.Conn, hostNonce, guestNonce string) (string, error) {
	st := c.ConnectionState()
	k, err := st.ExportKeyingMaterial("random-games nearby", []byte(hostNonce+guestNonce), 4)
	if err != nil {
		return "", err
	}
	return fmt.Sprintf("%04d", binary.BigEndian.Uint32(k)%10000), nil
}

func newCert() (tls.Certificate, error) {
	pub, key, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		return tls.Certificate{}, err
	}
	tmpl := &x509.Certificate{SerialNumber: big.NewInt(1), NotBefore: time.Now().Add(-48 * time.Hour), NotAfter: time.Now().Add(48 * time.Hour)}
	der, err := x509.CreateCertificate(rand.Reader, tmpl, tmpl, pub, key)
	if err != nil {
		return tls.Certificate{}, err
	}
	return tls.Certificate{Certificate: [][]byte{der}, PrivateKey: key}, nil
}
