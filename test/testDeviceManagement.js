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

/** Calls loadDevices of the device manager for the adapter and returns the devices it adds */
function loadDevices(adapter) {
    const { default: PingDeviceManagement } = require('../build/lib/DeviceManagement');
    const devices = [];
    PingDeviceManagement.prototype.loadDevices.call(
        { adapter },
        { setTotalDevices() {}, addDevice: device => devices.push(device) },
    );
    return devices;
}

describe('Device manager (#459)', function () {
    it('finds the task by the address, also with "use name" and a name with "-"', function () {
        const adapter = createAdapter();
        adapter.config.devices = [{ ip: ' 192.168.1.10 ', name: 'Micha-PC', use_name: true, enabled: true }];
        adapter.pingTaskList = [
            { host: '192.168.1.10', online: true, mac: '01:23:45:67:89:ab', stateAlive: 'ping.0.Micha-PC' },
        ];

        assert.strictEqual(adapter.getTaskByHost('192.168.1.10'), adapter.pingTaskList[0]);

        const devices = loadDevices(adapter);
        assert.strictEqual(devices.length, 1);
        assert.strictEqual(devices[0].status.connection, 'connected');
        assert.strictEqual(devices[0].backgroundColor, 'green');
        assert.strictEqual(devices[0].model, '01:23:45:67:89:ab');
        assert.ok(devices[0].actions.find(action => action.id === 'wol'));
    });

    it('re-ping and Wake-on-LAN use the task of the address', async function () {
        const adapter = createAdapter();
        const task = { host: '192.168.1.10', online: false, mac: '01:23:45:67:89:ab' };
        adapter.pingTaskList = [task];
        const used = [];
        adapter.pingSingleDevice = async t => used.push(t) && true;
        adapter.sendWakeOnLan = async t => void used.push(t);

        assert.strictEqual(await adapter.rePingDevice('Micha-PC', '192.168.1.10'), true);
        await adapter.sendWoLForDevice('Micha-PC', '192.168.1.10');
        assert.deepStrictEqual(used, [task, task]);
    });

    it('compares an IPv6 address with and without brackets', function () {
        const adapter = createAdapter();
        adapter.pingTaskList = [{ host: '[fd00::1]' }];
        assert.strictEqual(adapter.getTaskByHost('fd00::1'), adapter.pingTaskList[0]);
        assert.strictEqual(adapter.getTaskByHost('192.168.1.10'), undefined);
    });
});
