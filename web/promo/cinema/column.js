/**
 * A column of critters on a path, as the messages the server sends: a critter is announced once with its speed
 * and the renderer moves it on by the battle clock. Depends on the shot time only, so recordings repeat exactly.
 */
export class Column {
  /**
   * @param {{iids:string[], count:number, spacing?:number, speed?:number, lead?:number, scale?:number}} o
   *   spacing: path steps between critters; speed: path steps per second;
   *   lead: path steps the first critter has already walked at shot time 0
   * @param {number} length  steps of the path
   * @param {number} cid0  id of the first critter
   */
  constructor({ iids, count, spacing = 0.9, speed = 1, lead = 0, scale = 1 }, length, cid0) {
    Object.assign(this, { iids, count, spacing, speed, lead, scale, length, cid0 });
    this._there = new Set();
  }

  /** Steps the i-th critter has walked at `time` (negative: not on the path yet). */
  steps(i, time) {
    return this.lead + time * this.speed - i * this.spacing;
  }

  /** What changed until shot time `time`: {new_critters, removed_critters}. */
  at(time) {
    const fresh = [];
    const removed = [];
    for (let i = 0; i < this.count; i++) {
      const cid = this.cid0 + i;
      const progress = this.steps(i, time) / this.length;
      const walking = progress >= 0 && progress < 1;
      if (walking && !this._there.has(cid)) {
        this._there.add(cid);
        fresh.push({
          cid, health: 10, max_health: 10, path_progress: progress, iid: this.iids[i % this.iids.length],
          speed: this.speed, path_length: this.length, scale: this.scale,
        });
      } else if (!walking && this._there.delete(cid)) removed.push({ cid });
    }
    return { new_critters: fresh, removed_critters: removed };
  }
}
