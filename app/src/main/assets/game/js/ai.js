import { clamp } from './geom.js';

const DIFF = {
  easy: { speed: 0.84, lat: 26, look: 1.0, err: 0.9 },
  normal: { speed: 0.94, lat: 32, look: 1.0, err: 0.5 },
  hard: { speed: 1.02, lat: 38, look: 1.0, err: 0.2 },
};

// The car's turn rate at a given speed (mirrors Car.update) — used to work out cornering speeds.
const turnRate = v => 2.0 * clamp(v / 7, 0, 1) / (1 + v / 55);

/** Simple racing-line follower with corner braking, overtaking and rubber-banding. */
export class BotDriver {
  constructor(car, track, difficulty, rand, keepSpeed = false) {
    this.car = car;
    this.track = track;
    const d = DIFF[difficulty] || DIFF.normal;
    this.d = d;
    this.rand = rand;
    this.skill = 0.97 + rand() * 0.06;
    if (!keepSpeed) car.maxSpeed *= d.speed * this.skill;
    this.lane = (rand() - 0.5) * track.halfW * 1.0;
    this.laneTarget = this.lane;
    this.laneTimer = 2 + rand() * 4;
    this.wobble = rand() * 10;
  }

  safeSpeed(curv) {
    const c = Math.abs(curv);
    if (c < 1e-4) return 999;
    // limited by turning ability and by lateral grip
    let v = 90;
    while (v > 8 && v * c > 0.85 * turnRate(v)) v -= 1;
    return Math.min(v, Math.sqrt(this.d.lat / c));
  }

  update(dt, cars, player, time) {
    const car = this.car, tr = this.track;
    const N = tr.N;
    const v = Math.max(0, car.speed);

    // choose a lane: prefer inside of upcoming corner, avoid cars ahead
    this.laneTimer -= dt;
    if (this.laneTimer <= 0) {
      this.laneTimer = 2 + this.rand() * 4;
      this.laneTarget = (this.rand() - 0.5) * tr.halfW * 1.1;
    }
    const aheadIdx = (car.idx + Math.round(40 / tr.ds)) % N;
    const upcoming = tr.curv[aheadIdx];
    let lane = this.laneTarget + clamp(upcoming * 300, -1, 1) * tr.halfW * 0.45;
    for (const o of cars) {
      if (o === car) continue;
      const gap = o.dist - car.dist;
      if (gap > 0 && gap < 18 && Math.abs(o.lat - lane) < 3.2) {
        lane = o.lat + (o.lat > 0 ? -4.2 : 4.2);
      }
    }
    lane = clamp(lane, -tr.halfW + 1.8, tr.halfW - 1.8);
    this.lane += (lane - this.lane) * Math.min(1, dt * 1.5);

    // steering toward a look-ahead point
    const look = 9 + v * 0.45;
    const tgt = tr.pointAt(car.s + look, this.lane, this._tmp || (this._tmp = {}));
    const dx = tgt.x - car.x, dz = tgt.z - car.z;
    const fx = Math.sin(car.heading), fz = Math.cos(car.heading);
    const rx = -fz, rz = fx;
    const ang = Math.atan2(dx * rx + dz * rz, dx * fx + dz * fz);
    const wob = Math.sin(time * 0.7 + this.wobble) * 0.03 * this.d.err;
    car.input.steer = clamp(ang * 2.6 + wob, -1, 1);

    // speed control from curvature ahead
    const range = Math.round((20 + v * 1.6) / tr.ds);
    let target = 999;
    for (let k = 2; k < range; k += 2) {
      const c = tr.curv[(car.idx + k) % N];
      const dist = k * tr.ds;
      // speed we can still brake down to before reaching that point
      const vs = this.safeSpeed(c);
      const reach = Math.sqrt(vs * vs + 2 * 26 * dist);
      if (reach < target) target = reach;
    }
    target = Math.min(target, this.safeSpeed(tr.curv[car.idx]) * 1.05);

    // rubber band
    if (player) {
      const gap = car.dist - player.dist;
      const rb = clamp(-gap / 400, -0.08, 0.1);
      target *= 1 + rb;
      car.maxSpeedBoost = rb;
    }

    if (v < target - 1) { car.input.throttle = 1; car.input.brake = 0; }
    else if (v > target + 2) { car.input.throttle = 0; car.input.brake = clamp((v - target) / 10, 0.2, 1); }
    else { car.input.throttle = 0.5; car.input.brake = 0; }
    if (car.speed < 3 && Math.abs(ang) > 1.2) { car.input.brake = 1; car.input.throttle = 0; car.input.steer = -car.input.steer; }
    car.input.nitro = this.d.speed > 0.9 && car.nitro > 0.5 && Math.abs(upcoming) < 0.002 && v > 40 && this.rand() < 0.02 ? true : (car.boosting && car.nitro > 0.1 && Math.abs(upcoming) < 0.003);
  }
}
