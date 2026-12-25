const assert = require('node:assert');
const EventEmitter = require('node:events');

/** Loads build/main.js with a fake adapter-core and returns an instance */
function createAdapter() {
    class Adapter extends EventEmitter {
        constructor(options) {
            super();
            this.namespace = `${options.name}.0`;
            this.config = {};
            this.log = { debug() {}, info() {}, warn() {}, error() {} };
        }
    }
    const fake = { Adapter, I18n: { translate: text => text, getTranslatedObject: text => ({ en: text }) } };
    const corePath = require.resolve('@iobroker/adapter-core');
    const mainPath = require.resolve('../build/main.js');
    const saved = require.cache[corePath];
    require.cache[corePath] = { id: corePath, filename: corePath, loaded: true, exports: fake };
    delete require.cache[mainPath];
    try {
        return require(mainPath)({});
    } finally {
        delete require.cache[mainPath];
        if (saved) {
            require.cache[corePath] = saved;
        } else {
            delete require.cache[corePath];
        }
    }
}

describe('Role of the alive states', function () {
    const roles = config =>
        Object.fromEntries(
            createAdapter()
                .prepareObjectsForHost('host', { ip: '192.168.1.1', name: 'Phone', ...config })
                .states.map(state => [state._id, state.common.role]),
        );

    it('is sensor.presence without "Extended Info"', function () {
        assert.deepStrictEqual(roles({}), { 'ping.0.host.192_168_1_1': 'sensor.presence' });
    });

    it('is sensor.presence with "Extended Info", time and rps stay values', function () {
        assert.deepStrictEqual(roles({ extended_info: true }), {
            'ping.0.host.192_168_1_1.alive': 'sensor.presence',
            'ping.0.host.192_168_1_1.time': 'value.interval',
            'ping.0.host.192_168_1_1.rps': 'value',
        });
    });

    it('is changed in existing objects', async function () {
        const adapter = createAdapter();
        const { states } = adapter.prepareObjectsForHost('host', { ip: '192.168.1.1', name: 'Phone' });
        const old = { ...states[0], common: { ...states[0].common, role: 'indicator.reachable' } };
        const extended = {};
        adapter.extendObjectAsync = async (id, obj) => (extended[id] = obj.common.role);
        await adapter.syncObjects({ channels: [], states, pingTaskList: [] }, { [old._id]: old });
        assert.deepStrictEqual(extended, { 'ping.0.host.192_168_1_1': 'sensor.presence' });
    });
});
