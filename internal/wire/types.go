package wire

import (
	"crypto/sha256"
	"encoding/json"
	"errors"
	"regexp"
	"strings"

	"github.com/libp2p/go-libp2p/core/crypto"
	"github.com/libp2p/go-libp2p/core/peer"
)

const (
	MaxUpdate   = 128 << 10
	MaxMembers  = 32
	MaxSequence = 20000
	MaxFrame    = 768 << 10
	BatchSize   = 4
)

var uuid = regexp.MustCompile(`^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$`)

type Grant struct {
	Board     string `json:"board"`
	Member    string `json:"member"`
	Signature []byte `json:"signature"`
}

type Update struct {
	Origin    string `json:"origin"`
	Sequence  int64  `json:"sequence"`
	Data      []byte `json:"data"`
	Signature []byte `json:"signature"`
}

type Invitation struct {
	Version int     `json:"version"`
	Grant   Grant   `json:"grant"`
	Roster  []Grant `json:"roster"`
	Address string  `json:"address"`
}

func Owner(board string) (peer.ID, error) {
	owner, suffix, ok := strings.Cut(board, ".")
	if !ok || len(board) > 120 || !uuid.MatchString(suffix) {
		return "", errors.New("invalid board ID")
	}
	return ParsePeer(owner)
}

func ParsePeer(value string) (peer.ID, error) {
	id, err := peer.Decode(value)
	if err != nil || id.String() != value {
		return "", errors.New("invalid peer ID")
	}
	key, err := id.ExtractPublicKey()
	if err != nil || key.Type() != crypto.Ed25519 {
		return "", errors.New("an Ed25519 peer ID is required")
	}
	return id, nil
}

func grantMessage(g Grant) []byte {
	data, _ := json.Marshal([]string{"dtb/grant/1", g.Board, g.Member})
	return data
}

func SignGrant(key crypto.PrivKey, board, member string) (Grant, error) {
	g := Grant{Board: board, Member: member}
	signature, err := key.Sign(grantMessage(g))
	g.Signature = signature
	if err != nil {
		return g, err
	}
	return g, g.Verify()
}

func (g Grant) Verify() error {
	if _, err := ParsePeer(g.Member); err != nil {
		return err
	}
	owner, err := Owner(g.Board)
	if err != nil {
		return err
	}
	return verify(owner, g.Signature, grantMessage(g))
}

func updateMessage(board string, u Update) []byte {
	digest := sha256.Sum256(u.Data)
	data, _ := json.Marshal(struct {
		Domain, Board, Origin string
		Sequence              int64
		Digest                [32]byte
	}{"dtb/update/1", board, u.Origin, u.Sequence, digest})
	return data
}

func (u *Update) Sign(key crypto.PrivKey, board string) error {
	var err error
	u.Signature, err = key.Sign(updateMessage(board, *u))
	return err
}

func (u Update) Verify(board string) error {
	if len(u.Data) == 0 || len(u.Data) > MaxUpdate || u.Sequence < 1 || u.Sequence > MaxSequence {
		return errors.New("invalid update size or sequence")
	}
	id, err := ParsePeer(u.Origin)
	if err != nil {
		return err
	}
	return verify(id, u.Signature, updateMessage(board, u))
}

func verify(id peer.ID, signature, data []byte) error {
	if len(signature) != 64 {
		return errors.New("invalid signature length")
	}
	key, err := id.ExtractPublicKey()
	if err != nil {
		return err
	}
	valid, err := key.Verify(data, signature)
	if err != nil || !valid {
		return errors.New("invalid signature")
	}
	return nil
}
