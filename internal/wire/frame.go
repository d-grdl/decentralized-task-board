package wire

import (
	"encoding/binary"
	"encoding/json"
	"errors"
	"io"
)

type Frame struct {
	Kind    string           `json:"kind"`
	Grant   *Grant           `json:"grant,omitempty"`
	Roster  []Grant          `json:"roster,omitempty"`
	Vector  map[string]int64 `json:"vector,omitempty"`
	Updates []Update         `json:"updates,omitempty"`
}

func Read(r io.Reader, kind string) (Frame, error) {
	var header [4]byte
	var f Frame
	if _, err := io.ReadFull(r, header[:]); err != nil {
		return f, err
	}
	n := binary.BigEndian.Uint32(header[:])
	if n == 0 || n > MaxFrame {
		return f, errors.New("invalid frame length")
	}
	data := make([]byte, n)
	if _, err := io.ReadFull(r, data); err != nil {
		return f, err
	}
	if err := json.Unmarshal(data, &f); err != nil {
		return f, err
	}
	if (kind != "" && f.Kind != kind) || len(f.Roster) > MaxMembers || len(f.Vector) > MaxMembers || len(f.Updates) > BatchSize {
		return f, errors.New("invalid frame")
	}
	return f, nil
}

func Write(w io.Writer, f Frame) error {
	data, err := json.Marshal(f)
	if err != nil {
		return err
	}
	if len(data) > MaxFrame {
		return errors.New("frame too large")
	}
	packet := make([]byte, 4+len(data))
	binary.BigEndian.PutUint32(packet, uint32(len(data)))
	copy(packet[4:], data)
	n, err := w.Write(packet)
	if err == nil && n != len(packet) {
		return io.ErrShortWrite
	}
	return err
}
