CREATE TABLE boards (
 id TEXT PRIMARY KEY,
 hidden INTEGER NOT NULL DEFAULT 0,
 entries INTEGER NOT NULL DEFAULT 0,
 bytes INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE grants (
 board TEXT NOT NULL REFERENCES boards(id),
 member TEXT NOT NULL,
 signature BLOB NOT NULL,
 prefix INTEGER NOT NULL DEFAULT 0,
 PRIMARY KEY (board, member)
);
CREATE TABLE updates (
 cursor INTEGER PRIMARY KEY AUTOINCREMENT,
 board TEXT NOT NULL,
 origin TEXT NOT NULL,
 sequence INTEGER NOT NULL,
 data BLOB NOT NULL,
 signature BLOB NOT NULL,
 digest BLOB NOT NULL,
 UNIQUE(board,origin,sequence),
 FOREIGN KEY(board,origin) REFERENCES grants(board,member)
);
CREATE INDEX updates_cursor ON updates(board,cursor);
CREATE INDEX updates_digest ON updates(board,origin,digest);
CREATE TABLE peers (
 id TEXT PRIMARY KEY,
 address TEXT NOT NULL,
 name TEXT NOT NULL
);
PRAGMA user_version = 1;
