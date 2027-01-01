package nearby

import (
	"bufio"
	"crypto/tls"
	"io"
	"math/rand/v2"
	"net"
	"strings"
	"testing"
	"time"
)

// These play the part of someone on the network using their own program instead
// of the app, so they need no multicast: they connect straight to the port.

// attackable hosts a game and returns the address it listens on.
func attackable(t *testing.T) (*Manager, string) {
	t.Helper()
	host := New()
	t.Cleanup(host.Stop)
	ln, err := tls.Listen("tcp4", "127.0.0.1:0", &tls.Config{Certificates: []tls.Certificate{mustCert(t)}, MinVersion: tls.VersionTLS13})
	if err != nil {
		t.Fatal(err)
	}
	host.mu.Lock()
	s, err := host.begin("chess", "Hosty", "hosting")
	if err != nil {
		t.Fatal(err)
	}
	s.closers = append(s.closers, func() { ln.Close() })
	host.mu.Unlock()
	go host.listen(s, ln)
	return host, ln.Addr().String()
}

func mustCert(t *testing.T) tls.Certificate {
	c, err := newCert()
	if err != nil {
		t.Fatal(err)
	}
	return c
}

func knock(addr string) (*tls.Conn, *bufio.Scanner, error) {
	c, err := tls.DialWithDialer(&net.Dialer{Timeout: time.Second}, "tcp4", addr, &tls.Config{InsecureSkipVerify: true})
	if err != nil {
		return nil, nil, err
	}
	c.SetDeadline(time.Now().Add(3 * time.Second))
	return c, bufio.NewScanner(c), nil
}

// ask gets as far as the host showing the request.
func ask(t *testing.T, addr string) (*tls.Conn, *bufio.Scanner) {
	t.Helper()
	c, lines, err := knock(addr)
	if err != nil {
		t.Fatal(err)
	}
	writeHello(c, hello{T: "join", Game: "chess", Name: "Mallory"})
	if h, ok := readHello(lines); !ok || h.T != "commit" {
		t.Fatalf("no commitment: %+v", h)
	}
	n, _ := newNonce()
	writeHello(c, hello{T: "nonce", Value: n})
	if h, ok := readHello(lines); !ok || h.T != "reveal" {
		t.Fatalf("no reveal: %+v", h)
	}
	return c, lines
}

func TestGarbageDoesNotBreakHosting(t *testing.T) {
	defer func(d time.Duration) { handshakeTimeout = d }(handshakeTimeout)
	handshakeTimeout = 300 * time.Millisecond
	host, addr := attackable(t)

	junk := []string{
		"", "\n", "null\n", "[]\n", "{\n", `{"t":5}` + "\n", `{"t":"ok"}` + "\n",
		`{"t":"join","game":"go"}` + "\n",
		`{"t":"join","game":"chess"}` + "\n" + `{"t":"nonce","v":"zz"}` + "\n",
		`{"t":"join","game":"chess"}` + "\n" + `{"t":"ok"}` + "\n",
		strings.Repeat("A", 1<<20), strings.Repeat(`{"a":`, 2000) + "\n",
	}
	for range 200 {
		b := make([]byte, rand.IntN(600))
		for i := range b {
			b[i] = byte(rand.IntN(256))
		}
		junk = append(junk, string(b)+"\n")
	}
	for i, j := range junk {
		// raw bytes with no TLS, then the same inside TLS
		if raw, err := net.Dial("tcp4", addr); err == nil {
			raw.SetDeadline(time.Now().Add(time.Second))
			io.WriteString(raw, j)
			raw.Close()
		}
		if c, _, err := knock(addr); err == nil {
			io.WriteString(c, j)
			c.Close()
		}
		if st := host.Poll(); st.Status != "hosting" {
			t.Fatalf("junk %d left the host %+v", i, st)
		}
	}
	// silent connections are dropped, so they can't hold every slot for good
	var idle []net.Conn
	for range 20 {
		if c, err := net.Dial("tcp4", addr); err == nil {
			idle = append(idle, c)
		}
	}
	defer func() {
		for _, c := range idle {
			c.Close()
		}
	}()
	time.Sleep(time.Second)
	ask(t, addr)
	waitFor(t, host, "a real request after all that", is("asking"))
}

func TestNumberCannotBeHunted(t *testing.T) {
	host, addr := attackable(t)
	for range maxAbandoned {
		c, _ := ask(t, addr)
		waitFor(t, host, "the request", is("asking"))
		c.Close()
		waitFor(t, host, "it being dropped", func(s State, _ []string) bool { return s.Status != "asking" })
	}
	if st := host.Poll(); st.Status != "closed" {
		t.Fatalf("still %+v", st)
	}
	if c, _, err := knock(addr); err == nil {
		c.Close()
		t.Fatal("still listening")
	}
}

func TestFloodAfterJoining(t *testing.T) {
	host, addr := attackable(t)
	c, lines := ask(t, addr)
	waitFor(t, host, "the request", is("asking"))
	host.Answer(true)
	if h, ok := readHello(lines); !ok || h.T != "ok" {
		t.Fatalf("not let in: %+v", h)
	}
	go func() {
		for range 100000 {
			if _, err := io.WriteString(c, "x\n"); err != nil {
				return
			}
		}
	}()
	time.Sleep(time.Second) // don't poll: let the queue fill
	st := host.Poll()
	if st.Status != "closed" || len(st.Messages) > maxQueued {
		t.Fatalf("status %s with %d messages", st.Status, len(st.Messages))
	}
}

func FuzzAnnouncement(f *testing.F) {
	f.Add([]byte(`{"rg":2,"id":"0123456789abcdef","game":"chess","name":"Al","port":5}`))
	f.Add([]byte(`{"rg":2,"id":null,"port":1e999}`))
	f.Fuzz(func(t *testing.T, packet []byte) {
		m := New()
		m.mu.Lock()
		s, _ := m.begin("chess", "", "browsing")
		m.mu.Unlock()
		m.heard(s, packet, net.IPv4(10, 0, 0, 9))
		for _, g := range m.Poll().Games {
			if len([]rune(g.Name)) > 20 {
				t.Fatalf("long name %q", g.Name)
			}
		}
		m.Stop()
	})
}
