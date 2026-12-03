'use strict';
// Fake Marstek device for trying the app without hardware.
//   node scripts/mock-device.js            -> listens on 127.0.0.2:30000
// In the app use IP 127.0.0.2 and port 30000.
const dgram = require('node:dgram');

const HOST = process.env.MOCK_HOST || '127.0.0.2';
const PORT = Number(process.env.MOCK_PORT) || 30000;
const CAPACITY = 5120;

let soc = Number(process.env.MOCK_SOC) || 42;
let mode = 'Auto';
let batPower = 1200; // + charging
let passiveUntil = 0;
let lastPassive = null;
const PV = process.env.MOCK_PV === undefined ? 650 : Number(process.env.MOCK_PV);
const GRID = process.env.MOCK_GRID === undefined ? 120 : Number(process.env.MOCK_GRID);
const FROZEN = process.env.MOCK_FROZEN === '1';
const TOT = process.env.MOCK_TOT ? JSON.parse(process.env.MOCK_TOT) : [120500, 90210, 183400]; // grid in, grid out, PV (Wh)

if (!FROZEN) setInterval(() => {
  if (passiveUntil && Date.now() > passiveUntil) {
    passiveUntil = 0;
    mode = 'Auto';
    batPower = 800;
  }
  soc = Math.min(100, Math.max(5, soc + (batPower / CAPACITY) * (5 / 3600) * 100 * 30));
  if (soc >= 100 || soc <= 5) batPower = -batPower;
}, 5000);

const server = dgram.createSocket({ type: 'udp4', reuseAddr: true });
server.on('message', (msg, rinfo) => {
  let req;
  try {
    req = JSON.parse(msg.toString());
  } catch {
    return;
  }
  const reply = (result) => server.send(JSON.stringify({ id: req.id, src: 'VenusC-mock', result }), rinfo.port, rinfo.address);
  const jitter = () => Math.round((Math.random() - 0.5) * 30);
  switch (req.method) {
    case 'Marstek.GetDevice':
      return reply({ device: 'VenusE (mock)', ver: 111, ble_mac: 'AABBCCDDEEFF', wifi_mac: 'AABBCCDDEE00', wifi_name: 'HOME', ip: HOST });
    case 'ES.GetStatus':
      return reply({ id: 0, bat_soc: Math.round(soc), bat_cap: CAPACITY, pv_power: PV, ongrid_power: GRID, offgrid_power: 0, ...(process.env.MOCK_NOBAT === '1' ? {} : { bat_power: batPower + jitter() }), total_pv_energy: TOT[2], total_grid_output_energy: TOT[1], total_grid_input_energy: TOT[0], total_load_energy: 612300 });
    case 'ES.GetMode':
      return reply({ id: 0, mode, ongrid_power: 120, offgrid_power: 0, bat_soc: Math.round(soc) });
    case 'Bat.GetStatus':
      return reply({ id: 0, soc: Math.round(soc), charg_flag: true, dischrg_flag: true, bat_temp: 27.5, bat_capacity: (soc / 100) * CAPACITY, rated_capacity: CAPACITY });
    case 'EM.GetStatus':
      return reply({ id: 0, ct_state: 1, a_power: 100, b_power: 10, c_power: 10, total_power: 120 });
    case 'ES.SetMode': {
      const cfg = req.params.config;
      mode = cfg.mode;
      if (cfg.mode === 'Passive') {
        lastPassive = cfg.passive_cfg;
        batPower = -lastPassive.power;
        passiveUntil = Date.now() + lastPassive.cd_time * 1000;
      } else if (cfg.mode === 'Manual') {
        batPower = -cfg.manual_cfg.power;
      } else {
        batPower = 800;
      }
      console.log('SetMode', JSON.stringify(cfg));
      return reply({ id: 0, set_result: true });
    }
    default:
      return server.send(JSON.stringify({ id: req.id, src: 'VenusC-mock', error: { code: -32601, message: 'Method not found' } }), rinfo.port, rinfo.address);
  }
});
server.bind(PORT, HOST, () => console.log(`Mock Marstek listening on ${HOST}:${PORT}`));
