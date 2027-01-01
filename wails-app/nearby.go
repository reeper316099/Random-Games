package main

import "randomgames/internal/nearby"

// Playing someone else on the same network without invite codes. The games poll
// NearbyPoll while this is in use; nothing listens or announces until asked to.

// NearbyHost announces a game under a nickname.
func (a *App) NearbyHost(game, name string) error { return a.nearby.Host(game, name) }

// NearbyBrowse searches for people hosting a game.
func (a *App) NearbyBrowse(game string) error { return a.nearby.Browse(game) }

// NearbyJoin asks to join a game found by NearbyBrowse.
func (a *App) NearbyJoin(id, name string) error { return a.nearby.Join(id, name) }

// NearbyAnswer lets the person asking in, or turns them away.
func (a *App) NearbyAnswer(accept bool) { a.nearby.Answer(accept) }

// NearbySend passes a message to the other player.
func (a *App) NearbySend(msg string) error { return a.nearby.Send(msg) }

// NearbyPoll reports what has happened.
func (a *App) NearbyPoll() nearby.State { return a.nearby.Poll() }

// NearbyStop ends hosting, searching or the connection.
func (a *App) NearbyStop() { a.nearby.Stop() }
