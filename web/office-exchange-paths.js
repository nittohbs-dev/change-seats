import { DESK_X, TREE_Z } from './komorebi-layout.js';

// 歩く道は OfficeNav の [x, y]、カメラだけ Three.js の [x, 高さ, -y]。
// 各席の往路を共有する。帰りは同じ道を終点からたどる。
export function createExchangePaths(office, nav, seats) {
  const room = office === 'komorebi' ? komorebiPaths() : himejiPaths(nav);
  function fromSeat(destination) {
    const cache = new Map();
    return id => {
      if (!seats.has(id)) return null;
      if (!cache.has(id)) cache.set(id, room.path(seats.get(id), destination));
      return cache.get(id);
    };
  }
  return { exit: fromSeat(room.door), welcome: fromSeat(room.host), enter: room.enter, focus: room.focus };
}

function himejiPaths(nav) {
  // 東ロビーの既存の外出地点から、ラウンジ手前の通路へ。
  const [lobby, door] = nav.routes.find(r => r.activity === 'outside').points;
  const host = [5.25, .75], guest = [13.25, .75];
  function path({ id, x, y }, destination) {
    const points = [[x, y]];
    let stand = nav.stands.get(id);
    // 中央の椅子とソファは、通常の降り口まで直進すると隣の人を横切る。
    if (id === 5) points.push([16.75, -19.25], [16.75, -21.75]);
    if (id === 20) {
      points.push([13, 14.65], [13, 5.25]);
      stand = [12.75, 4.75];
    }
    if (id === 19) points.push([1, 14.55], [1, 12.25]);
    if (destination === door) return [...points, ...nav.route(stand, lobby), door];
    // 東から出迎えるときは、相手の立ち位置を南か北に回り込む。
    const via = stand[0] > 12 ? [9.25, stand[1] > 0 ? 4.75 : -2.75] : host;
    points.push(...nav.route(stand, via));
    if (via !== host) points.push(host);
    return points;
  }
  return {
    path, door, host, enter: [door, ...nav.route(lobby, guest)],
    focus: { position: [9.25, 18.6, 14.3], target: [9.25, 7.6, -.75], fov: 52 },
  };
}

function komorebiPaths() {
  // 南の両開き扉の足元。木の南側の丸椅子と入口マットの間で会う。
  const door = [0, -5.47], host = [-.65, -4.33], guest = [.65, -4.33];
  const radial = (angle, r) => [Math.sin(angle) * r, -TREE_Z - Math.cos(angle) * r];
  const step = Math.PI / 4;
  function path({ x, y, group, rot }, destination) {
    const points = [[x, y]];
    const side = Math.sign(x) || -1;
    if (group === 'tree') {
      // ベンチから隣り合う天板の中間にずれ、丸椅子より外の半径3.5mの通路へ。
      const angle = Math.min(rot, 2 * Math.PI - rot);
      const gap = Math.max(step / 2, angle - step / 2);
      points.push(radial(side * gap, 1.3));
      for (let a = gap; a > 0; a -= step) points.push(radial(side * a, 3.5));
    } else {
      // 背もたれを避けて椅子の横へ。窓側は執務机の内側、外列は壁沿いに回る。
      const outer = group === 'desk' && Math.abs(x) > DESK_X;
      if (group === 'window') {
        points.push([x - side * .52, y - .08], [x - side * .68, 3.7], [side * 3.55, 3.46]);
      } else {
        const aisle = outer ? 7.43 : 3.55;
        points.push([x, y - .65], [side * aisle, y - .85]);
      }
      if (outer) points.push([side * 7.43, -2.56]);
      else if (y > 0) points.push([side * 3.5, -1.36]);  // 東西の丸椅子を過ぎてから木の方へ曲がる。
      points.push([side * 2.95, -2.61], radial(side * step / 2, 3.5));
    }
    if (destination === host && side > 0) points.push([.08, -3.87]);
    points.push(destination);
    return points;
  }
  return {
    path, door, host, enter: [door, guest],
    focus: { position: [0, 1.9, 7.94], target: [0, 1.3, 4.33], fov: 48 },
  };
}
