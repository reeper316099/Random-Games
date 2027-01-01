package nearby

import (
	"net"
	"strings"
	"testing"
	"time"
)

// waitFor polls until ok, collecting any messages on the way.
func waitFor(t *testing.T, m *Manager, what string, ok func(State, []string) bool) State {
	t.Helper()
	var got []string
	for end := time.Now().Add(5 * time.Second); time.Now().Before(end); time.Sleep(20 * time.Millisecond) {
		st := m.Poll()
		got = append(got, st.Messages...)
		if ok(st, got) {
			st.Messages = got
			return st
		}
	}
	t.Fatalf("timed out waiting for %s; last state %+v", what, m.Poll())
	return State{}
}

func is(status string) func(State, []string) bool {
	return func(s State, _ []string) bool { return s.Status == status }
}

// find hosts a game and waits for the guest to see it. Machines without multicast skip.
func find(t *testing.T) (host, guest *Manager, id string) {
	t.Helper()
	host, guest = New(), New()
	t.Cleanup(func() { host.Stop(); guest.Stop() })
	if err := guest.Browse("chess"); err != nil {
		t.Skip("no multicast here:", err)
	}
	if err := host.Host("chess", "Hosty"); err != nil {
		t.Fatal(err)
	}
	for end := time.Now().Add(4 * time.Second); time.Now().Before(end); time.Sleep(50 * time.Millisecond) {
		for _, g := range guest.Poll().Games {
			if g.Name == "Hosty" {
				return host, guest, g.ID
			}
		}
	}
	t.Skip("announcements don't arrive on this machine")
	return
}

func TestJoinAcceptAndTalk(t *testing.T) {
	host, guest, id := find(t)
	if err := guest.Join(id, "Guesty"); err != nil {
		t.Fatal(err)
	}
	asked := waitFor(t, host, "the request", is("asking"))
	if asked.Peer != "Guesty" || len(asked.Code) != 4 {
		t.Fatalf("bad request %+v", asked)
	}
	if err := host.Send("early"); err == nil {
		t.Fatal("sent before accepting")
	}
	waiting := waitFor(t, guest, "the number", func(s State, _ []string) bool { return s.Code != "" })
	if waiting.Code != asked.Code {
		t.Fatalf("numbers differ: %s and %s", waiting.Code, asked.Code)
	}
	host.Answer(true)
	waitFor(t, host, "host connected", is("connected"))
	joined := waitFor(t, guest, "guest connected", is("connected"))
	if joined.Peer != "Hosty" {
		t.Fatalf("peer %q", joined.Peer)
	}
	for _, msg := range []string{"one", "two"} {
		if err := host.Send(msg); err != nil {
			t.Fatal(err)
		}
	}
	if err := guest.Send("three"); err != nil {
		t.Fatal(err)
	}
	waitFor(t, guest, "host messages", func(_ State, got []string) bool { return strings.Join(got, ",") == "one,two" })
	waitFor(t, host, "guest message", func(_ State, got []string) bool { return strings.Join(got, ",") == "three" })
	if guest.Send("a\nb") == nil || guest.Send(strings.Repeat("x", maxLine)) == nil {
		t.Fatal("bad message accepted")
	}
	guest.Stop()
	if st := waitFor(t, host, "the goodbye", is("closed")); st.Error != "Your friend left." {
		t.Fatalf("error %q", st.Error)
	}
}

func TestDecline(t *testing.T) {
	host, guest, id := find(t)
	if err := guest.Join(id, "Guesty"); err != nil {
		t.Fatal(err)
	}
	waitFor(t, host, "the request", is("asking"))
	host.Answer(false)
	if st := waitFor(t, guest, "the refusal", is("closed")); st.Error != "The host didn't let you in." {
		t.Fatalf("error %q", st.Error)
	}
	waitFor(t, host, "hosting again", is("hosting"))
}

func TestGuestGivesUpWhileAsking(t *testing.T) {
	host, guest, id := find(t)
	if err := guest.Join(id, "Guesty"); err != nil {
		t.Fatal(err)
	}
	waitFor(t, host, "the request", is("asking"))
	guest.Stop()
	waitFor(t, host, "hosting again", is("hosting"))
}

func TestAnnouncementsAreChecked(t *testing.T) {
	m := New()
	defer m.Stop()
	m.mu.Lock()
	s, err := m.begin("chess", "", "browsing")
	m.mu.Unlock()
	if err != nil {
		t.Fatal(err)
	}
	from := net.IPv4(10, 0, 0, 9)
	for _, bad := range []string{
		"junk",
		`{"rg":1,"id":"0123456789abcdef","game":"chess","name":"a","port":5}`,
		`{"rg":2,"id":"short","game":"chess","name":"a","port":5}`,
		`{"rg":2,"id":"0123456789abcdef","game":"go","name":"a","port":5}`,
		`{"rg":2,"id":"0123456789abcdef","game":"chess","name":"a","port":0}`,
	} {
		m.heard(s, []byte(bad), from)
	}
	if n := len(m.Poll().Games); n != 0 {
		t.Fatalf("accepted %d bad announcements", n)
	}
	m.heard(s, []byte(`{"rg":2,"id":"0123456789abcdef","game":"chess","name":"Al","port":5}`), from)
	if g := m.Poll().Games; len(g) != 1 || g[0].Name != "Al" {
		t.Fatalf("got %+v", g)
	}
}

func TestBroadcastAddress(t *testing.T) {
	_, n, _ := net.ParseCIDR("192.168.1.0/24")
	if got := broadcastOf(n).String(); got != "192.168.1.255" {
		t.Fatalf("got %s", got)
	}
	_, six, _ := net.ParseCIDR("fe80::/64")
	if broadcastOf(six) != nil {
		t.Fatal("broadcast on IPv6")
	}
}

func TestCleanName(t *testing.T) {
	for in, want := range map[string]string{
		"": "Player", "  Sam  ": "Sam", "a\nb\u202Ec": "abc", strings.Repeat("é", 30): strings.Repeat("é", 20),
	} {
		if got := CleanName(in); got != want {
			t.Errorf("CleanName(%q) = %q, want %q", in, got, want)
		}
	}
}
