/**
 * SQLite index schema. The index never stores raw telemetry — samples stay in
 * the .duckdb files; only metadata, lap summaries and an optional
 * distance-resampled trace cache live here.
 *
 * Migrations are append-only: never edit an entry once released, add a new one.
 */
export const MIGRATIONS: readonly string[] = [
    // v1
    `
    CREATE TABLE sessions (
        id              INTEGER PRIMARY KEY,
        file_path       TEXT    NOT NULL,
        file_hash       TEXT    NOT NULL UNIQUE,      -- sha256 of the .duckdb, dedupes copies/imports
        file_size       INTEGER NOT NULL,
        file_mtime_ms   INTEGER NOT NULL,
        origin          TEXT    NOT NULL CHECK (origin IN ('lmu', 'import')),
        archived_path   TEXT,                         -- copy under %APPDATA%, survives deletion of the original
        file_missing    INTEGER NOT NULL DEFAULT 0,
        status          TEXT    NOT NULL DEFAULT 'unparsed' CHECK (status IN ('unparsed', 'parsed', 'error')),
        parser_version  INTEGER NOT NULL DEFAULT 0,   -- re-parse rows below the current reader version
        error           TEXT,
        track           TEXT,
        track_layout    TEXT,
        car             TEXT,
        car_class       TEXT,
        driver          TEXT,
        session_type    TEXT,
        recorded_at     TEXT,
        setup_json      TEXT,
        lap_count       INTEGER,
        best_lap_ms     INTEGER,
        indexed_at      TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    );
    CREATE INDEX sessions_file_path ON sessions(file_path);
    CREATE INDEX sessions_track_car ON sessions(track, car);

    CREATE TABLE laps (
        id              INTEGER PRIMARY KEY,
        session_id      INTEGER NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
        lap_number      INTEGER NOT NULL,
        lap_time_ms     INTEGER,
        sector1_ms      INTEGER,
        sector2_ms      INTEGER,
        sector3_ms      INTEGER,
        is_valid        INTEGER NOT NULL DEFAULT 0,
        start_ts        REAL,                         -- session timestamps of the lap boundaries (s)
        end_ts          REAL,
        UNIQUE (session_id, lap_number)
    );

    -- One reference lap per track + car ("references" is an SQL keyword).
    CREATE TABLE reference_laps (
        track           TEXT    NOT NULL,
        car             TEXT    NOT NULL,
        lap_id          INTEGER NOT NULL REFERENCES laps(id) ON DELETE CASCADE,
        is_manual       INTEGER NOT NULL DEFAULT 0,
        updated_at      TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
        PRIMARY KEY (track, car)
    );

    CREATE TABLE notes (
        id              INTEGER PRIMARY KEY,
        session_id      INTEGER NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
        lap_id          INTEGER REFERENCES laps(id) ON DELETE CASCADE,
        body            TEXT    NOT NULL,
        created_at      TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
        updated_at      TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    );

    CREATE TABLE tags (
        id              INTEGER PRIMARY KEY,
        name            TEXT    NOT NULL UNIQUE COLLATE NOCASE
    );

    CREATE TABLE session_tags (
        session_id      INTEGER NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
        tag_id          INTEGER NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
        PRIMARY KEY (session_id, tag_id)
    );

    CREATE TABLE settings (
        key             TEXT PRIMARY KEY,
        value           TEXT NOT NULL                 -- JSON
    );

    -- Optional cache of distance-resampled traces for fast comparisons.
    CREATE TABLE trace_cache (
        lap_id          INTEGER PRIMARY KEY REFERENCES laps(id) ON DELETE CASCADE,
        cache_version   INTEGER NOT NULL,
        step_m          REAL    NOT NULL,
        data            BLOB    NOT NULL,
        created_at      TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    );
    `,
    // v2: data from the telemetry reader (docs/SCHEMA.md)
    `
    ALTER TABLE sessions ADD COLUMN weather TEXT;
    ALTER TABLE sessions ADD COLUMN track_length_m REAL;
    ALTER TABLE laps ADD COLUMN kind TEXT NOT NULL DEFAULT 'lap' CHECK (kind IN ('lap', 'partial'));
    ALTER TABLE laps ADD COLUMN in_pits INTEGER NOT NULL DEFAULT 0;
    CREATE INDEX laps_session ON laps(session_id);
    `,
    // v3: manifest of imported .rses/.rlap packages (original lap numbers)
    `
    ALTER TABLE sessions ADD COLUMN manifest_json TEXT;
    `,
    // v4: references can no longer be pinned; pinned ones return to the fastest valid lap
    `
    UPDATE reference_laps SET
        is_manual = 0,
        updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
        lap_id = COALESCE((
            SELECT l.id FROM laps l JOIN sessions s ON s.id = l.session_id
            WHERE COALESCE(s.track_layout, s.track) = reference_laps.track AND s.car = reference_laps.car
              AND l.kind = 'lap' AND l.is_valid = 1 AND l.lap_time_ms IS NOT NULL
            ORDER BY l.lap_time_ms, l.id LIMIT 1
        ), lap_id)
    WHERE is_manual = 1;
    `,
    // v5: multiple games. Sessions get their game and the timing source, recordings made
    // by the app itself get origin 'recorded', references are per game. SQLite cannot alter
    // a CHECK constraint, so both tables are rebuilt (migrate() turns foreign keys off).
    `
    CREATE TABLE sessions_v5 (
        id              INTEGER PRIMARY KEY,
        file_path       TEXT    NOT NULL,
        file_hash       TEXT    NOT NULL UNIQUE,
        file_size       INTEGER NOT NULL,
        file_mtime_ms   INTEGER NOT NULL,
        origin          TEXT    NOT NULL CHECK (origin IN ('lmu', 'import', 'recorded')),
        game            TEXT    NOT NULL DEFAULT 'lmu',
        archived_path   TEXT,
        file_missing    INTEGER NOT NULL DEFAULT 0,
        status          TEXT    NOT NULL DEFAULT 'unparsed' CHECK (status IN ('unparsed', 'parsed', 'error')),
        parser_version  INTEGER NOT NULL DEFAULT 0,
        error           TEXT,
        track           TEXT,
        track_layout    TEXT,
        car             TEXT,
        car_class       TEXT,
        driver          TEXT,
        session_type    TEXT,
        recorded_at     TEXT,
        setup_json      TEXT,
        lap_count       INTEGER,
        best_lap_ms     INTEGER,
        indexed_at      TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
        weather         TEXT,
        track_length_m  REAL,
        manifest_json   TEXT,
        timing          TEXT    NOT NULL DEFAULT 'official' CHECK (timing IN ('official', 'measured'))
    );
    INSERT INTO sessions_v5 (id, file_path, file_hash, file_size, file_mtime_ms, origin, archived_path, file_missing,
        status, parser_version, error, track, track_layout, car, car_class, driver, session_type, recorded_at,
        setup_json, lap_count, best_lap_ms, indexed_at, weather, track_length_m, manifest_json)
    SELECT id, file_path, file_hash, file_size, file_mtime_ms, origin, archived_path, file_missing,
        status, parser_version, error, track, track_layout, car, car_class, driver, session_type, recorded_at,
        setup_json, lap_count, best_lap_ms, indexed_at, weather, track_length_m, manifest_json FROM sessions;
    DROP TABLE sessions;
    ALTER TABLE sessions_v5 RENAME TO sessions;
    CREATE INDEX sessions_file_path ON sessions(file_path);
    CREATE INDEX sessions_game_track_car ON sessions(game, track, car);

    CREATE TABLE reference_laps_v5 (
        game            TEXT    NOT NULL,
        track           TEXT    NOT NULL,
        car             TEXT    NOT NULL,
        lap_id          INTEGER NOT NULL REFERENCES laps(id) ON DELETE CASCADE,
        is_manual       INTEGER NOT NULL DEFAULT 0,
        updated_at      TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
        PRIMARY KEY (game, track, car)
    );
    INSERT INTO reference_laps_v5 (game, track, car, lap_id, is_manual, updated_at)
    SELECT 'lmu', track, car, lap_id, is_manual, updated_at FROM reference_laps;
    DROP TABLE reference_laps;
    ALTER TABLE reference_laps_v5 RENAME TO reference_laps;
    `,
    // v6: any number of sectors (some games have more than three): a JSON array of ms / null.
    // sector1_ms … sector3_ms are no longer written.
    `
    ALTER TABLE laps ADD COLUMN sectors_json TEXT;
    UPDATE laps SET sectors_json = CASE WHEN kind = 'lap' THEN json_array(sector1_ms, sector2_ms, sector3_ms) ELSE '[]' END;
    `,
    // v7: LMU result logs (UserData\Log\Results, docs/SCHEMA.md › Result logs). One row per file;
    // drivers, laps and events of the session as JSON (a few hundred kB per file at most).
    // Matched to telemetry sessions by track, session type and time — not stored.
    `
    CREATE TABLE result_files (
        id              INTEGER PRIMARY KEY,
        file_path       TEXT    NOT NULL UNIQUE,
        file_size       INTEGER NOT NULL,
        file_mtime_ms   INTEGER NOT NULL,
        parser_version  INTEGER NOT NULL,
        error           TEXT
    );
    CREATE TABLE results (
        id              INTEGER PRIMARY KEY,
        file_id         INTEGER NOT NULL UNIQUE REFERENCES result_files(id) ON DELETE CASCADE,
        game            TEXT    NOT NULL DEFAULT 'lmu',
        setting         TEXT,
        track_venue     TEXT,
        track_course    TEXT,
        track_event     TEXT,
        track_length_m  REAL,
        game_version    TEXT,
        session_type    TEXT    NOT NULL,
        session_key     TEXT    NOT NULL,
        started_at      TEXT    NOT NULL,
        ended_at        TEXT    NOT NULL,
        minutes         INTEGER,
        data_json       TEXT    NOT NULL
    );
    CREATE INDEX results_track_time ON results(game, track_venue, started_at);
    `,
]
