// logger.js — human-readable log file for a Deliveroo agent
//
// Every run writes a new file:  logs/agent-<timestamp>.log
// Line format:  HH:MM:SS.mmm  +elapsed  LEVEL  CATEGORY  message
//
// Env vars:
//   LOG_DIR      folder for log files            (default: ./logs)
//   LOG_CONSOLE  DEBUG|INFO|WARN|ERROR|OFF       (default: INFO) minimum level echoed to console.
//                The file always receives everything.

import fs from 'fs';
import path from 'path';

const LOG_DIR = process.env.LOG_DIR ?? 'logs';
fs.mkdirSync(LOG_DIR, { recursive: true });

const startedAt = new Date();
const stamp = startedAt.toISOString().replace(/[:.]/g, '-');
export const logFile = path.join(LOG_DIR, `agent-${stamp}.log`);
const stream = fs.createWriteStream(logFile, { flags: 'a' });

const LEVELS = { DEBUG: 0, INFO: 1, WARN: 2, ERROR: 3, OFF: 99 };
const consoleLevel = LEVELS[(process.env.LOG_CONSOLE ?? 'INFO').toUpperCase()] ?? LEVELS.INFO;

function fmt(v) {
  if (typeof v === 'string') return v;
  try { return JSON.stringify(v); } catch { return String(v); }
}

function write(level, category, message, data) {
  const now = new Date();
  const time = now.toISOString().slice(11, 23);
  const elapsed = ((now - startedAt) / 1000).toFixed(1).padStart(7);
  const line =
    `${time} +${elapsed}s ${level.padEnd(5)} ${category.padEnd(8)} ${message}` +
    (data !== undefined ? ` ${fmt(data)}` : '');
  stream.write(line + '\n');
  if (LEVELS[level] >= consoleLevel) console.log(line);
}

// ---------------------------------------------------------------- basic API

export const log = {
  debug: (cat, msg, data) => write('DEBUG', cat, msg, data),
  info:  (cat, msg, data) => write('INFO',  cat, msg, data),
  warn:  (cat, msg, data) => write('WARN',  cat, msg, data),
  error: (cat, msg, data) => write('ERROR', cat, msg, data),

  /** Visual separator, e.g. log.section('Step 3: belief revision') */
  section(title) {
    const bar = '='.repeat(70);
    stream.write(`\n${bar}\n== ${title}\n${bar}\n`);
    if (consoleLevel <= LEVELS.INFO) console.log(`\n== ${title}`);
  },
};

log.section(`Agent run started ${startedAt.toISOString()}`);

// ------------------------------------------------------------ action wrapper

/**
 * Wraps an agent action so its result and duration are logged.
 *   const ok = await action('move up', () => client.move('up'));
 * A false / null result is logged as WARN (invalid actions raise the
 * server's warnings counter; 1000 warnings = disconnection).
 */
export async function action(name, fn) {
  const t = Date.now();
  let result;
  try {
    result = await fn();
  } catch (e) {
    log.error('ACTION', `${name} threw`, e?.message ?? e);
    throw e;
  }
  const ms = Date.now() - t;
  const failed = result === false || result == null;
  write(failed ? 'WARN' : 'INFO', 'ACTION', `${name} -> ${fmt(result)} (${ms}ms)`);
  return result;
}

// ------------------------------------------------------------ socket events

/**
 * Logs every event the server sends, in a compact readable form.
 * Identical consecutive sensing payloads are skipped to keep the file readable.
 *
 * Old SDK:  attachSocketLogger(client.socket)
 * New SDK:  attachSocketLogger(socket)   // whatever object exposes socket.io's onAny
 */
export function attachSocketLogger(socket) {
  const last = new Map();      // event -> last payload string
  const skipped = new Map();   // event -> identical payloads skipped

  const changed = (event, payload) => {
    const s = fmt(payload);
    if (last.get(event) === s) {
      skipped.set(event, (skipped.get(event) ?? 0) + 1);
      return false;
    }
    const n = skipped.get(event);
    if (n) log.debug('EVENT', `(${n} identical "${event}" events skipped)`);
    skipped.set(event, 0);
    last.set(event, s);
    return true;
  };

  const parcel = p => `${p.id}@(${p.x},${p.y}) r=${p.reward}${p.carriedBy ? ` carriedBy=${p.carriedBy}` : ''}`;
  const agent  = a => `${a.name ?? a.id}@(${a.x},${a.y}) score=${a.score}`;

  socket.onAny((event, ...args) => {
    const [a] = args;
    switch (event) {
      case 'connect':
        return log.info('CONNECT', 'connected to server');
      case 'disconnect':
        return log.warn('CONNECT', 'disconnected', a);

      case 'you':
        if (changed(event, a)) log.info('ME', `${a.name} id=${a.id} pos=(${a.x},${a.y}) score=${a.score}`);
        return;

      case 'config':
        return log.info('CONFIG', 'server config', a);

      case 'tile':
        // old SDK sends one event per tile: keep in file, quiet on console
        return log.debug('MAP', 'tile', args.length > 1 ? args : a);

      case 'parcels sensing':
        if (changed(event, a)) log.info('PARCELS', `${a.length} in view`, a.map(parcel));
        return;

      case 'agents sensing':
        if (changed(event, a)) log.info('AGENTS', `${a.length} in view`, a.map(agent));
        return;

      case 'sensing': // new SDK: one combined event
        if (changed(event, a)) {
          log.info('SENSING',
            `parcels=${a.parcels?.length ?? 0} agents=${a.agents?.length ?? 0} crates=${a.crates?.length ?? 0}`);
          if (a.self) log.info('ME', fmt(a.self));
          if (a.parcels?.length) log.debug('PARCELS', 'detail', a.parcels.map(parcel));
          if (a.agents?.length) log.debug('AGENTS', 'detail', a.agents.map(agent));
        }
        return;

      case 'msg':
        return log.info('MSG', `from ${args[1] ?? args[0]}`, args.slice(2, 3)[0] ?? args);

      default:
        return log.info('EVENT', event, args);
    }
  });
}

// ------------------------------------------------------------ belief / decision

/**
 * Readable snapshot of the belief set. Expects the structure from the exercise:
 *   { me, parcels: Map, agents: Map, map: { width, height, deliveryTiles, spawnerTiles } }
 */
export function logBeliefs(b, label = 'belief snapshot') {
  const lines = [`--- ${label} ---`];

  if (b.me) {
    lines.push(`me: pos=(${b.me.x},${b.me.y}) score=${b.me.score} carrying=${b.me.carrying?.length ?? 0}`);
  }
  if (b.map) {
    lines.push(
      `map: ${b.map.width}x${b.map.height}  delivery=${b.map.deliveryTiles?.length ?? '?'}` +
      `  spawners=${b.map.spawnerTiles?.length ?? '?'}`
    );
  }

  const now = Date.now();
  if (b.parcels?.size) {
    lines.push(`parcels (${b.parcels.size}):`);
    for (const [id, p] of b.parcels) {
      const age = p.lastSeen ? `${((now - p.lastSeen) / 1000).toFixed(1)}s ago` : 'n/a';
      lines.push(
        `   ${String(id).padEnd(8)} (${p.x},${p.y})  reward=${p.reward}` +
        `${p.carriedBy ? `  carriedBy=${p.carriedBy}` : ''}  seen ${age}`
      );
    }
  } else {
    lines.push('parcels: none known');
  }

  if (b.agents?.size) {
    lines.push(`agents (${b.agents.size}):`);
    for (const [id, a] of b.agents) {
      const age = a.lastSeen ? `${((now - a.lastSeen) / 1000).toFixed(1)}s ago` : 'n/a';
      lines.push(`   ${String(a.name ?? id).padEnd(8)} (${a.x},${a.y})  seen ${age}`);
    }
  }

  stream.write(lines.join('\n') + '\n');
}

/**
 * Log why the agent chose (or switched) an intention.
 *   logDecision({ chosen: {type:'pickup', id:'p3'}, utility: 7.4,
 *                 options: [{ id:'p3', utility:7.4 }, { id:'p1', utility:3.1 }],
 *                 reason: 'highest utility' });
 */
export function logDecision({ chosen, utility, options = [], reason = '' }) {
  log.info('DECIDE', `${fmt(chosen)} utility=${utility?.toFixed?.(2) ?? utility}${reason ? ` (${reason})` : ''}`);
  for (const o of options) log.debug('DECIDE', `   option ${fmt(o)}`);
}

// ------------------------------------------------------------ safety net

process.on('uncaughtException', e => { log.error('PROCESS', 'uncaught exception', e?.stack ?? e); });
process.on('unhandledRejection', e => { log.error('PROCESS', 'unhandled rejection', e?.stack ?? e); });
process.on('exit', () => { stream.end(); });