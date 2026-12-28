/** Where devices find each other. Everything left out falls back to the public PeerJS broker. */
export interface NetConfig {
  host?: string; port?: number; path?: string; secure?: boolean; key?: string;
  iceServers?: RTCIceServer[];
}

/** `?broker=http://127.0.0.1:9000/teer&ice=none` or `&ice=stun:stun.example.org,stun:…` */
export function netConfigFromUrl(search = typeof location === 'undefined' ? '' : location.search): NetConfig {
  const q = new URLSearchParams(search), cfg: NetConfig = {};
  const broker = q.get('broker'), ice = q.get('ice');
  if (broker) {
    try {
      const url = new URL(broker);
      if (url.protocol === 'http:' || url.protocol === 'https:') {
        cfg.host = url.hostname;
        cfg.secure = url.protocol === 'https:';
        cfg.port = url.port ? Number(url.port) : cfg.secure ? 443 : 80;
        cfg.path = url.pathname;
      }
    } catch { /* not an address: use the default */ }
  }
  if (ice === 'none') cfg.iceServers = [];
  else if (ice) {
    const urls = ice.split(',').filter((u) => /^stuns?:[\w.:-]+$/.test(u));
    if (urls.length) cfg.iceServers = [{ urls }];
  }
  return cfg;
}
