import { TICK_MS, TICK_RATE } from '../shared/constants';
import { ENCOUNTERS, difficultyName } from '../shared/encounters';
import { DEFAULT_JOB_ORDER, isJobId, jobById, type JobId } from '../shared/jobs';
import { hpScale, practiceParty } from '../shared/party';
import type { C2S, GameStartInfo } from '../shared/protocol';
import { Bot, spotFor } from '../shared/sim/bot';
import { Fight } from '../shared/sim/fight';
import type { Audio } from './audio';
import { clear, store } from './dom';
import { GameView } from './game/view';

/**
 * Offline practice, no room needed: ?sandbox&boss=0..4&hard&n=1..8&job=guardian&dummy&calm&lb&skip=90&until=岩牢&stage=0..2
 * (the entry screen's 離線練習 opens the menu in ui/practice.ts, which builds this address).
 * The fight runs in this browser with the same rules as the server. Computer players fill the rest of
 * the party (role caps apply), read the boss's attacks and play their rotations. dummy: the training
 * dummy instead of the duty's boss; calm: a dummy that does not attack, for measuring damage; lb: the
 * Limit Break gauge starts full; skip: a computer player plays my character for the first that many seconds,
 * then it is mine (to practise a later part of the fight); until: the same, up to when the boss starts
 * casting the move of that name; stage (the ultimate, boss=4): start from that stage (0 P1, 1 數字裁斷, 2 P2),
 * the party filled to at least 1 tank, 1 healer and 2 DPS. ?sandbox&gallery lines all 9 jobs up facing the camera, to compare their
 * looks (&shot: without the HUD, for a group picture such as the hub thumbnail).
 */
export function startSandbox(app: HTMLElement, audio: Audio): void {
  const q = new URLSearchParams(location.search);
  if (q.has('vfx')) {
    // the effect gallery (v0.9): loaded only when asked for
    void import('./vfxlab').then((m) => m.startVfxLab(app));
    return;
  }
  const int = (key: string, lo: number, hi: number, fallback: number) => {
    const raw = q.get(key);
    const v = Number(raw);
    return raw !== null && raw !== '' && Number.isInteger(v) ? Math.max(lo, Math.min(hi, v)) : fallback;
  };
  const enc = ENCOUNTERS[int('boss', 0, ENCOUNTERS.length - 1, 0)]!;
  const ultimate = enc.kind === 'ultimate';
  const hard = q.has('hard') || ultimate;
  // the ultimate: the stage to start from (0: P1)
  const stage = ultimate ? int('stage', 0, (enc.stages?.length ?? 1) - 1, 0) : 0;
  const calm = q.has('calm');
  const gallery = q.has('gallery');
  const dummy = q.has('dummy') || calm || gallery;
  const n = gallery ? 8 : int('n', ultimate ? 4 : 1, 8, 4);
  const jobParam = q.get('job');
  const myJob: JobId = isJobId(jobParam) ? jobParam : 'guardian';
  const jobs: JobId[] = gallery ? [myJob, ...DEFAULT_JOB_ORDER.filter((j) => j !== myJob)] : practiceParty(myJob, n, ultimate && !dummy);
  const roster = jobs.map((job, k) => (k === 0 ? { id: 'me', name: store.get('octaraid.name') || '你', job } : { id: `bot${k}`, name: `電腦${k}`, job }));
  const seed = Math.floor(Math.random() * 2 ** 31);
  const scale = hpScale(jobs);
  const fight = new Fight(enc, hard, roster, seed, { hpScale: scale, calm: calm || gallery, practice: dummy, stage });
  if (gallery) {
    // two rows of four south of the dummy, everyone facing the camera: tanks and healers behind, DPS in front
    roster.forEach((r) => {
      const p = fight.players.get(r.id)!;
      const back = jobById(r.job).role !== 'dps';
      const row = roster.filter((x) => (jobById(x.job).role !== 'dps') === back);
      const i = row.indexOf(r);
      p.x = (i - 1.5) * 2.1 + (back ? 0.6 : 0);
      p.z = back ? 5.4 : 7.6;
      p.f = 0;
    });
  }
  const info: GameStartInfo = {
    enc: enc.id,
    hard,
    seed,
    hpScale: scale,
    echo: 0,
    players: roster,
    foes: fight.foes.map((f) => ({ id: f.id, kind: f.kind, name: f.name, r: f.r })),
  };
  const bots = gallery ? [] : roster.slice(1).map((r) => new Bot(fight, r.id, spotFor(r.job, roster.filter((x) => x.job === r.job).indexOf(r))));
  const until = gallery ? null : q.get('until');
  const skip = gallery ? 0 : int('skip', 0, 600, until ? 600 : 0);
  if (skip > 0) {
    const stand = new Bot(fight, 'me', spotFor(myJob, 0));
    let found = false;
    while (!found && fight.phase !== 'over' && fight.fightTicks < skip * TICK_RATE) {
      stand.think();
      for (const b of bots) b.think();
      fight.step();
      found = !!until && !!fight.snapshot().ev?.some((e) => e.k === 'bcast' && e.n === until);
    }
  }

  let timer = 0;
  let view: GameView | null = null;
  const link = {
    send(m: C2S) {
      if (m.t === 'mv') {
        const fix = fight.move('me', m.x, m.z, m.f, performance.now());
        if (fix) view?.onCorrection(fix[0], fix[1]);
      } else if (m.t === 'use') {
        const r = fight.use('me', m.s, { target: m.tg, dx: m.dx, dz: m.dz });
        if (r !== 'ok' && r !== 'queued') view?.onDeny(m.s, r);
      } else if (m.t === 'jump') fight.jump('me');
      else if (m.t === 'chat') view?.addChat(roster[0]!.name, m.text);
      else if (m.t === 'endtest') fight.end('test');
    },
    leave() {
      window.clearInterval(timer);
      location.href = `${location.pathname}?practice`;
    },
  };
  const game = new GameView(info, 'me', link, audio);
  view = game;
  game.setHost(true);
  clear(app);
  app.append(game.root);
  if (gallery && q.has('shot')) game.showcase(0.3, 6.6);
  game.addChat(
    '',
    `離線練習：${enc.name}${hard || ultimate ? ` ${difficultyName(hard, enc.id)}` : ''}${ultimate && stage ? `（從${enc.stages?.[stage] ?? ''}開始）` : ''}，${roster.length} 人，對手是${fight.brain?.foe.name ?? fight.foes[0]?.name ?? ''}${calm ? '（不攻擊）' : ''}；電腦隊友會自己走位與出招。按「結束測試」或時間到就結束。`,
  );

  let lbFill = q.has('lb');
  timer = window.setInterval(() => {
    const now = performance.now();
    for (const b of bots) b.think(now);
    fight.step();
    if (lbFill && fight.phase === 'fight') {
      fight.lb = 100;
      lbFill = false;
    }
    game.onSnap(fight.snapshot());
    if (fight.phase === 'over' && fight.result) {
      window.clearInterval(timer);
      game.onEnd(fight.result, [
        { label: '再打一次', primary: true, onClick: () => location.reload() },
        { label: '換關卡', onClick: () => link.leave() },
      ]);
    }
  }, TICK_MS);
}
