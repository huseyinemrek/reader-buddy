// One shell command of a model, in a process of its own (sandbox.mjs starts it with Node's permission model, so that it
// reaches the book texts, the sessions and the library's database and no other file). just-bash brings the commands: no program of this
// computer runs. The model has all of the reader's data: `sql` reads and changes it, and `curl` and `web` reach the internet.
import { DatabaseSync } from 'node:sqlite';
import { watch } from './undo.mjs';

const MEMORY = 64 * 1024 * 1024;

let input = '';
for await (const part of process.stdin) input += part;
const { shell: address, command, folder, talks, database, turn, files, seconds } = JSON.parse(input);
// (Named by its address: looking the package up would read folders this process may not see.)
const { Bash, InMemoryFs, MountableFs, OverlayFs, defineCommand } = await import(address);

/** Data is the model's to change, and a change can be undone; the shape of the tables belongs to the program. */
const SHAPE = /^(?:attach|detach|vacuum|create|drop|alter|reindex|begin|commit|end|rollback|savepoint|release|pragma(?!\s+(?:main\.)?table_))\b/iu;
const bare = sql => sql.replace(/^(?:\s|;|--[^\n]*(?:\n|$)|\/\*[\s\S]*?\*\/)+/u, '');
let db = null;
function runSql(text) {
    if (!db) { db = new DatabaseSync(database); db.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000'); watch(db, turn); }
    const answers = [];
    db.exec('BEGIN');
    try {
        for (let rest = bare(text); rest; ) {
            if (SHAPE.test(rest)) throw new Error('Only data can be read and changed here (SELECT, INSERT, UPDATE, DELETE), not the tables themselves.');
            const statement = db.prepare(rest), rows = statement.all();
            answers.push(rows.length || /^(?:select|with|values|explain|pragma)\b/iu.test(rest) ? JSON.stringify(rows, null, 1) : `${db.prepare('SELECT changes() AS n').get().n} rows changed`);
            rest = bare(rest.slice(statement.sourceSQL.length));
        }
        db.exec('COMMIT');
    } catch (error) { db.exec('ROLLBACK'); throw error; }
    return `${answers.join('\n')}\n`;
}
const sql = defineCommand('sql', async (args, { stdin }) => {
    try { return { stdout: runSql(args.join(' ') || String(stdin)), stderr: '', exitCode: 0 }; }
    catch (error) { return { stdout: '', stderr: `sql: ${error.message}\n`, exitCode: 1 }; }
});
// shortcut: only Wikipedia, for search engines ask programs to prove they are people; replace it once an engine with a key is chosen.
const web = defineCommand('web', async (args, { exec, cwd }) => {
    const found = [];
    for (const language of ['tr', 'en']) {
        const { stdout } = await exec(`curl -sL --max-time 8 'https://${language}.wikipedia.org/w/api.php?action=query&list=search&format=json&srlimit=5&srsearch=${encodeURIComponent(args.join(' ')).replaceAll("'", '%27')}'`, { cwd });
        try { for (const { title, snippet } of JSON.parse(stdout).query.search) found.push(`${title}\nhttps://${language}.wikipedia.org/wiki/${encodeURIComponent(title.replaceAll(' ', '_'))}\n${snippet.replace(/<[^>]+>/gu, '')}\n`); } catch { /* This one did not answer. */ }
    }
    return found.length ? { stdout: found.join('\n'), stderr: '', exitCode: 0 } : { stdout: '', stderr: 'web: no results\n', exitCode: 1 };
});

const disk = new MountableFs({ base: new InMemoryFs({ '/tmp/.keep': '', ...Object.fromEntries(Object.entries(files).map(([name, text]) => [`/library/${name}`, text])) }) });
for (const [name, root] of Object.entries({ books: folder, ...talks })) disk.mount(`/library/${name}`, new OverlayFs({ root, mountPoint: '/', maxMemoryBytes: MEMORY }));
const shell = new Bash({ fs: disk, cwd: '/library', customCommands: [sql, web], network: { dangerouslyAllowFullInternetAccess: true, denyPrivateRanges: true }, executionLimits: { maxExecutionTimeMs: seconds * 1000, maxFileSystemBytes: MEMORY } });
const { stdout, stderr, exitCode } = await shell.exec(command);
process.stdout.write(JSON.stringify({ stdout, stderr, exitCode, changed: Boolean(db?.prepare('SELECT 1 FROM undo WHERE turn = ?').get(turn)) }));
