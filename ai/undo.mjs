// Every row a model changes can be put back. SQLite itself writes down the opposite of each change, for every table there is.
const quoted = name => `"${name.replaceAll('"', '""')}"`, text = value => `'${value.replaceAll("'", "''")}'`;

/** From now on each change made through this connection is written down under `turn`. */
export function watch(db, turn) {
    db.exec('PRAGMA recursive_triggers = ON');   // what a REPLACE pushes out counts too
    for (const { name } of db.prepare("SELECT name FROM main.sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name <> 'undo'").all()) {
        const table = quoted(name), info = db.prepare('SELECT name, pk FROM pragma_table_info(?)').all(name), columns = info.map(column => quoted(column.name)), keys = info.filter(({ pk }) => pk).map(column => quoted(column.name));
        const same = (row, names) => names.map((column, i) => `${text(`${i ? ' AND ' : ' WHERE '}${column} IS `)} || quote(${row}.${column})`).join(' || ');
        const opposite = {
            INSERT: `${text(`DELETE FROM ${table}`)} || ${same('new', keys)}`,
            DELETE: `${text(`INSERT INTO ${table} (${columns.join(', ')}) VALUES (`)} || ${columns.map(column => `quote(old.${column})`).join(" || ',' || ")} || ')'`,
            // Only the columns that changed, and only while they hold what the model wrote: what the reader has done since stays.
            UPDATE: `${text(`UPDATE ${table} SET ${keys[0]} = ${keys[0]}`)} || ${columns.map(column => `CASE WHEN old.${column} IS new.${column} THEN '' ELSE ${text(`, ${column} = iif(${column} IS `)} || quote(new.${column}) || ', ' || quote(old.${column}) || ${text(`, ${column})`)} END`).join(' || ')} || ${same('new', keys)}`
        };
        for (const [change, sql] of Object.entries(opposite)) db.exec(`CREATE TEMP TRIGGER ${quoted(`undo ${change} ${name}`)} AFTER ${change} ON main.${table} BEGIN INSERT INTO undo (turn, sql) VALUES (${text(turn)}, ${sql}); END`);
    }
}
/** Puts back everything changed under `turn`; all of it or nothing. Gives the number of changes. */
export function undo(db, turn) {
    const steps = db.prepare('SELECT sql FROM undo WHERE turn = ? ORDER BY id DESC').all(turn);
    db.exec('BEGIN; PRAGMA defer_foreign_keys = ON');
    try { for (const { sql } of steps) db.exec(sql); db.prepare('DELETE FROM undo WHERE turn = ?').run(turn); db.exec('COMMIT'); }
    catch (error) { db.exec('ROLLBACK'); throw error; }
    return steps.length;
}
