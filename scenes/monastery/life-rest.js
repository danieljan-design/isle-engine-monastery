// The hot-spring rest, life's side (look round 3, enrichment 6). The mountaineer's part is in characters-mountaineer.js
// (hero.restK: a few seconds into a bath his breath stops, he sighs, snow settles on his hat, the view eases in).
// Here, while he rests: the steam round him thickens (a plume of the water's own steam puffs at his seat, rising with
// hero.restK), and a yak ambles over from the herd to warm its nose at the pool's edge beside him (life-yaks.js
// visit); when he gets up the steam thins back and the yak wanders home.
//
// The steam is the water module's own puffs: one source of ours added through `water.addSteam` (water.md), made on
// the first rest and moved and turned up and down from then on (rate 0 while he is up). Nothing is drawn here.

const STEAM_RATE = 9; // puffs a second at the rest's full (the pool's own veil is about 3 over the whole top pool)
const YAK_AFTER = 0.55; // restK at which a yak sets off

export function buildRest(K, places, yaks) {
  const { cond } = K;
  const hero = () => K.modules.characters?.mountaineer || null;
  let src = null; // the handle water.addSteam gave us
  const at = { x: 0, y: 0, z: 0, rate: 0 }; // (reused: no allocation per frame)
  let visiting = false;
  let tried = false;
  let thin = 0; // 0..1: the plume leans off the visiting yak and thins while it warms its nose (look round 4, R4-L1)

  function source(x, y, z) {
    if (!src) {
      const add = K.modules.water?.addSteam;
      if (typeof add !== 'function') return null;
      src = add({ x, y, z, r: 0.5, rate: 0, size: 0.44, life: 1.25, tint: 1, cov: 1 });
    }
    at.x = x;
    at.y = y;
    at.z = z;
    return src;
  }

  /** where the yak stands: on the bank beside him (life-yaks.js finds a free spot 2.2 to 2.6 m off), to his right on
   * screen and a little nearer the view than he is, facing him, its nose over the water by his head. Look round 4
   * (R4-L1): it stood a little behind him, inside the steam plume (which rises half a metre behind him), and the
   * steam's dither turned it into a checker ghost; now the plume is behind it and only its muzzle reaches the edge */
  function yakSpot(h) {
    const r = K.rig.right, f = K.rig.forward;
    const fl = Math.hypot(f.x, f.z) || 1;
    return { near: { x: h.pos.x, z: h.pos.z }, side: [r.x - (0.5 * f.x) / fl, r.z - (0.5 * f.z) / fl], r0: 2.2 };
  }

  function update(dt) {
    const h = hero();
    const rk = h?.restK ?? 0;
    const sitting = !!h?.sitting;
    // the steam round him
    if (rk > 0.01 || src) {
      // (rising round him and just behind him as the view sees it, so he stays readable in front of it)
      const f = K.rig.forward, fl = Math.hypot(f.x, f.z) || 1;
      const want = visiting && yaks?.visiting === 'warm' ? 1 : 0;
      thin += (want - thin) * Math.min(1, dt * 0.8);
      // (with the yak beside him the plume sits a little to his other side, away from its head)
      const r = K.rig.right, side = -0.6 * thin;
      const x = (h?.pos.x ?? 0) + (f.x / fl) * 0.5 + r.x * side, z = (h?.pos.z ?? 0) + (f.z / fl) * 0.5 + r.z * side;
      const level = K.modules.water?.levelAt?.(x, z);
      const s = h ? source(x, Number.isFinite(level) ? level : h.pos.y + 0.4, z) : null;
      if (s) {
        at.rate = STEAM_RATE * rk * rk * (1 - 0.5 * thin);
        s.set(at);
      }
    }
    // the yak: over once he has settled, home once he is up (or the storm comes)
    if (!yaks) return;
    if (sitting && rk > YAK_AFTER && !visiting && !tried && cond.blizzard < 0.5) {
      tried = true;
      const spot = yakSpot(h);
      visiting = !!(spot && yaks.visit(spot));
    }
    if (visiting && (!sitting || cond.blizzard > 0.5 || !yaks.visiting)) {
      if (yaks.visiting) yaks.endVisit();
      visiting = false;
    }
    if (!sitting) tried = false;
  }

  return {
    update,
    get steam() {
      return src ? src.rate : 0;
    },
    get yak() {
      return yaks?.visiting ?? null;
    },
    stats: () => ({ steam: src ? +src.rate.toFixed(2) : 0, yak: yaks?.visiting ?? null }),
  };
}
