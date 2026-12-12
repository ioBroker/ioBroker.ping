const assert = require('node:assert');
const EventEmitter = require('node:events');

/** Loads build/main.js with a fake adapter-core and returns an instance that records setStateAsync */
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
    let adapter;
    try {
        adapter = require(mainPath)({});
    } finally {
        delete require.cache[mainPath];
        if (saved) {
            require.cache[corePath] = saved;
        } else {
            delete require.cache[corePath];
        }
    }
    adapter.written = {};
    adapter.setStateAsync = async (id, state) => (adapter.written[id] = state);
    return adapter;
}

describe('State unreachable with role indicator.maintenance.unreach (#490)', function () {
    for (const extended_info of [true, false]) {
        const mode = extended_info ? 'with Extended Info' : 'without Extended Info';

        it(`${mode}: is created read-only next to the unchanged alive state`, function () {
            const adapter = createAdapter();
            const { ping_task, states } = adapter.prepareObjectsForHost('myHost', {
                ip: '192.168.1.1',
                name: 'Router',
                extended_info,
            });
            const alive = extended_info ? 'ping.0.myHost.192_168_1_1.alive' : 'ping.0.myHost.192_168_1_1';
            const unreach = extended_info
                ? 'ping.0.myHost.192_168_1_1.unreachable'
                : 'ping.0.myHost.192_168_1_1_unreachable';
            assert.strictEqual(ping_task.stateAlive, alive);
            assert.strictEqual(ping_task.stateUnreach, unreach);

            const aliveObj = states.find(s => s._id === alive);
            assert.strictEqual(aliveObj.common.role, 'indicator.reachable');
            assert.strictEqual(aliveObj.common.write, true);

            const unreachObj = states.find(s => s._id === unreach);
            assert.ok(unreachObj, 'unreachable state prepared');
            assert.strictEqual(unreachObj.common.role, 'indicator.maintenance.unreach');
            assert.strictEqual(unreachObj.common.type, 'boolean');
            assert.strictEqual(unreachObj.common.read, true);
            assert.strictEqual(unreachObj.common.write, false);
            assert.strictEqual(unreachObj.common.def, false);
            assert.strictEqual(unreachObj.common.name, 'Router unreachable');
        });

        it(`${mode}: is always the inverted alive state`, async function () {
            const adapter = createAdapter();
            const { ping_task } = adapter.prepareObjectsForHost('myHost', { ip: '192.168.1.1', extended_info });

            await adapter.setDeviceStates(ping_task, { host: '192.168.1.1', alive: true, ms: 3 });
            assert.deepStrictEqual(adapter.written[ping_task.stateAlive], { val: true, ack: true });
            assert.deepStrictEqual(adapter.written[ping_task.stateUnreach], { val: false, ack: true });

            await adapter.setDeviceStates(ping_task, { host: '192.168.1.1', alive: false, ms: null });
            assert.deepStrictEqual(adapter.written[ping_task.stateAlive], { val: false, ack: true });
            assert.deepStrictEqual(adapter.written[ping_task.stateUnreach], { val: true, ack: true });
        });
    }

    it('is not subscribed as a writable device state', async function () {
        const adapter = createAdapter();
        adapter.host = 'myHost';
        adapter.config = { devices: [{ ip: '192.168.1.1', extended_info: true }] };
        adapter.getAdapterObjectsAsync = async () => ({});
        adapter.setObjectAsync = async () => {};
        await adapter.syncConfig();
        assert.ok(adapter.stateToTask.has('ping.0.myHost.192_168_1_1.alive'));
        assert.ok(!adapter.stateToTask.has('ping.0.myHost.192_168_1_1.unreachable'));
    });

    it('is kept for a configured host and deleted with a removed one', async function () {
        const adapter = createAdapter();
        adapter.host = 'myHost';
        adapter.config = { devices: [{ ip: '192.168.1.1' }] };
        const deleted = [];
        adapter.delObjectAsync = async id => deleted.push(id);
        adapter.setObjectAsync = async () => {};
        adapter.extendObject = async () => {};
        adapter.extendObjectAsync = async () => {};
        const old = adapter.prepareObjectsByConfig();
        const oldObjects = Object.fromEntries([old.device, ...old.states].map(o => [o._id, o]));
        // the old host 192.168.1.2 is not configured anymore
        oldObjects['ping.0.myHost.192_168_1_2'] = { type: 'state', common: {}, native: {} };
        oldObjects['ping.0.myHost.192_168_1_2_unreachable'] = { type: 'state', common: {}, native: {} };

        await adapter.syncObjects(adapter.prepareObjectsByConfig(), oldObjects);
        assert.deepStrictEqual(deleted.sort(), ['ping.0.myHost.192_168_1_2', 'ping.0.myHost.192_168_1_2_unreachable']);
    });
});
