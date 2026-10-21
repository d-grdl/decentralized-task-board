package wire

import (
	"bytes"
	"encoding/binary"
	"testing"
)

func TestFrameLimitsAndTruncation(t *testing.T) {
	var buf bytes.Buffer
	if err := Write(&buf, Frame{Kind: "hello", Vector: map[string]int64{"origin": 12}}); err != nil {
		t.Fatal(err)
	}
	valid := bytes.Clone(buf.Bytes())
	frame, err := Read(&buf, "hello")
	if err != nil || frame.Vector["origin"] != 12 {
		t.Fatal(frame, err)
	}
	for _, payload := range [][]byte{valid[:3], valid[:len(valid)-1], {0, 0, 0, 0}, {0, 0, 0, 2, '[', ']'}} {
		if _, err = Read(bytes.NewReader(payload), "hello"); err == nil {
			t.Fatal("accepted malformed frame", payload)
		}
	}
	var header [4]byte
	binary.BigEndian.PutUint32(header[:], MaxFrame+1)
	if _, err = Read(bytes.NewReader(header[:]), "hello"); err == nil {
		t.Fatal("accepted oversized frame")
	}
}
