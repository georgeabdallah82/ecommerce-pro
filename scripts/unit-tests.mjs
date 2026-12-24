// The unit tests, always on the in-memory store (lib/prisma.ts), never on a real database.
//
// They are written for it: some make orders with fixed numbers and stock for made-up products. Run with a database
// address in the environment (DATABASE_URL or NEON_DATABASE_URL, e.g. left over from running tests/db or a deploy),
// they used to fail on leftovers from earlier runs, and, worse, would have written their test orders into that
// database, the live one included if its address was set. CI runs them with no database already; this makes every run
// match it. The tests that need a real PostgreSQL are tests/db (npm run test:db), which ask for one explicitly.
import { spawn } from 'node:child_process'

const env = { ...process.env }
const dropped = ['DATABASE_URL', 'NEON_DATABASE_URL', 'DIRECT_URL'].filter(key => key in env)
for (const key of dropped) delete env[key]
if (dropped.length) console.log(`[unit tests] ignoring ${dropped.join(', ')}: unit tests use the in-memory store (database tests: npm run test:db)`)

const child = spawn('tsx', ['--test', 'tests/**/*.test.ts', 'app/**/__tests__/*.test.ts', ...process.argv.slice(2)], { stdio: 'inherit', env, shell: process.platform === 'win32' })
child.on('exit', (code, signal) => process.exit(signal ? 1 : code ?? 1))
