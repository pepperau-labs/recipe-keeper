import { connect } from 'mqtt';

const topic = 'recipe_keeper';
const availability = topic + '/availability';
const sensors = [
  ['recipe_of_the_day', 'Recipe of the day', 'mdi:silverware-fork-knife'],
  ['recipe_count', 'Recipe count', 'mdi:book-open-page-variant'],
  ['sync_status', 'Sync status', 'mdi:sync'],
];

export function dailyRecipe(recipes, timeZone, date = new Date()) {
  if (!recipes.length) return null;
  const calendar = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  const parts = Object.fromEntries(calendar.formatToParts(date).map((p) => [p.type, p.value]));
  const day = Date.UTC(+parts.year, +parts.month - 1, +parts.day) / 86400000;
  const sorted = [...recipes].sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0));
  return sorted[day % sorted.length];
}

export function discovery() {
  return sensors.map(([id, name, icon]) => ({
    topic: 'homeassistant/sensor/' + topic + '/' + id + '/config',
    config: {
      name,
      icon,
      unique_id: topic + '_' + id,
      default_entity_id: 'sensor.' + topic + '_' + id,
      state_topic: topic + '/' + id,
      availability_topic: availability,
      device: { identifiers: [topic], name: 'Recipe Keeper' },
    },
  }));
}

export async function supervisorBroker(token) {
  const response = await fetch('http://supervisor/services/mqtt', {
    headers: { Authorization: 'Bearer ' + token },
    redirect: 'error',
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) throw new Error('MQTT service unavailable');
  const { data } = await response.json();
  if (!data?.host || !data?.port) throw new Error('MQTT service unavailable');
  return {
    host: data.host,
    port: Number(data.port),
    protocol: data.ssl ? 'mqtts' : 'mqtt',
    username: data.username,
    password: data.password,
  };
}

export function publishSensors(
  snapshot,
  broker = () => supervisorBroker(process.env.SUPERVISOR_TOKEN),
  connectClient = connect,
) {
  let client,
    stopped = false,
    connecting = false,
    last = {};
  function update(force = false) {
    if (!client?.connected) return;
    try {
      const { daily, count, sync } = snapshot();
      const values = {
        recipe_of_the_day: daily?.title || 'No recipes',
        recipe_count: String(count),
        sync_status: sync.status,
      };
      for (const [key, value] of Object.entries(values)) {
        if (force || last[key] !== value)
          client.publish(topic + '/' + key, value, { qos: 1, retain: true });
      }
      last = values;
    } catch {
      console.warn('Could not read the cookbook for MQTT.');
    }
  }
  function announce() {
    for (const { topic, config } of discovery())
      client.publish(topic, JSON.stringify(config), { qos: 1 });
    client.publish(availability, 'online', { retain: true, qos: 1 });
    update(true);
  }
  async function start() {
    if (stopped || connecting || client) return;
    connecting = true;
    try {
      const options = await broker();
      if (stopped) return;
      client = connectClient({
        ...options,
        reconnectPeriod: 0,
        connectTimeout: 10000,
        will: { topic: availability, payload: 'offline', qos: 1, retain: true },
      });
      client.on('error', () =>
        console.warn('MQTT connection unavailable. Retrying in one minute.'),
      );
      client.on('close', () => {
        client = null;
      });
      client.on('connect', () => {
        client.subscribe('homeassistant/status');
        announce();
      });
      client.on('message', (channel, body) => {
        if (channel === 'homeassistant/status' && body.toString() === 'online') announce();
      });
    } catch {
      console.warn('MQTT service unavailable. Retrying in one minute.');
    } finally {
      connecting = false;
    }
  }
  start();
  const timer = setInterval(() => (client ? update() : start()), 60000);
  timer.unref();
  return {
    update,
    stop() {
      stopped = true;
      clearInterval(timer);
      if (client?.connected) client.publish(availability, 'offline', { retain: true, qos: 1 });
      client?.end();
    },
  };
}
