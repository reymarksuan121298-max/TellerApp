// language: JavaScript, file: src/printer/usePrinter.js, target: React Native (Android / iOS)
// BLE thermal printer session: scan -> connect -> discover -> pick writable
// characteristic (using the provided UUID lists first) -> chunked ESC/POS writes.
import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {PermissionsAndroid, Platform} from 'react-native';
import {BleManager} from 'react-native-ble-plx';
import {PRINTER_CHARACTERISTIC_UUIDS, PRINTER_NAME_HINTS, PRINTER_SERVICE_UUIDS} from './uuids';
import {buildReceipt, buildTestReceipt, bytesToBase64} from './escpos';

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function ensurePermissions() {
  if (Platform.OS !== 'android') {
    return true;
  }
  const api = Number(Platform.Version);
  if (api >= 31) {
    const result = await PermissionsAndroid.requestMultiple([
      PermissionsAndroid.PERMISSIONS.BLUETOOTH_SCAN,
      PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT,
    ]);
    return Object.values(result).every(status => status === PermissionsAndroid.RESULTS.GRANTED);
  }
  const fine = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION);
  return fine === PermissionsAndroid.RESULTS.GRANTED;
}

export default function usePrinter() {
  const managerRef = useRef(null);
  const connRef = useRef(null);
  const scanTimerRef = useRef(null);
  const scanningRef = useRef(false);
  const [bluetoothState, setBluetoothState] = useState('Unknown');
  const [status, setStatus] = useState('idle'); // idle | scanning | connecting | connected
  const [devices, setDevices] = useState([]);
  const [device, setDevice] = useState(null);
  const [error, setError] = useState(null);
  const [printing, setPrinting] = useState(false);
  const [lastPrintAt, setLastPrintAt] = useState(null);

  useEffect(() => {
    const manager = new BleManager();
    managerRef.current = manager;
    let subscription = null;
    try {
      subscription = manager.onStateChange(state => setBluetoothState(state), true);
    } catch {
      // State observation is optional; scanning still reports its own errors.
    }
    return () => {
      if (scanTimerRef.current) {
        clearTimeout(scanTimerRef.current);
      }
      try {
        manager.stopDeviceScan();
      } catch {}
      try {
        subscription?.remove();
      } catch {}
      try {
        manager.destroy();
      } catch {}
      managerRef.current = null;
      connRef.current = null;
    };
  }, []);

  const stopScan = useCallback(() => {
    if (scanTimerRef.current) {
      clearTimeout(scanTimerRef.current);
      scanTimerRef.current = null;
    }
    scanningRef.current = false;
    try {
      managerRef.current?.stopDeviceScan();
    } catch {}
    setStatus(current => (current === 'scanning' ? 'idle' : current));
  }, []);

  const startScan = useCallback(async () => {
    const manager = managerRef.current;
    if (!manager || scanningRef.current) {
      return;
    }
    setError(null);
    const granted = await ensurePermissions().catch(() => false);
    if (!granted) {
      setError('Bluetooth permission was denied. Allow Nearby devices / Bluetooth to scan.');
      return;
    }
    if (bluetoothState && bluetoothState !== 'PoweredOn' && bluetoothState !== 'Unknown') {
      setError('Bluetooth is off. Turn it on, then scan again.');
      return;
    }

    setDevices([]);
    setStatus('scanning');
    scanningRef.current = true;
    try {
      manager.startDeviceScan(null, {allowDuplicates: false}, (scanError, scanned) => {
        if (scanError) {
          scanningRef.current = false;
          setError(scanError.message || 'Bluetooth scan failed.');
          setStatus('idle');
          try {
            manager.stopDeviceScan();
          } catch {}
          return;
        }
        if (!scanned) {
          return;
        }
        const name = scanned.localName || scanned.name || '';
        const services = (scanned.serviceUUIDs || []).map(uuid => String(uuid).toLowerCase());
        const likely = PRINTER_NAME_HINTS.test(name) || services.some(uuid => PRINTER_SERVICE_UUIDS.includes(uuid));
        if (!name && !likely) {
          return;
        }
        const entry = {
          id: scanned.id,
          name: name || 'Unnamed BLE device',
          rssi: scanned.rssi ?? null,
          likely,
          services,
        };
        setDevices(previous => {
          const index = previous.findIndex(item => item.id === scanned.id);
          if (index >= 0) {
            const next = [...previous];
            next[index] = {...next[index], ...entry};
            return next;
          }
          return [...previous, entry].sort(
            (a, b) => (b.likely ? 1 : 0) - (a.likely ? 1 : 0) || (b.rssi ?? -999) - (a.rssi ?? -999),
          );
        });
      });
      scanTimerRef.current = setTimeout(() => stopScan(), 12000);
    } catch (scanFailure) {
      scanningRef.current = false;
      setError(scanFailure?.message || 'Could not start the Bluetooth scan.');
      setStatus('idle');
    }
  }, [bluetoothState, stopScan]);

  const connect = useCallback(
    async deviceId => {
      const manager = managerRef.current;
      if (!manager) {
        return false;
      }
      stopScan();
      setError(null);
      setStatus('connecting');
      try {
        const granted = await ensurePermissions();
        if (!granted) {
          throw new Error('Bluetooth permission was denied.');
        }
        const connected = await manager.connectToDevice(deviceId, {timeout: 14000});
        let negotiatedMtu = 0;
        try {
          negotiatedMtu = await connected.requestMTU(512);
        } catch {}
        await connected.discoverAllServicesAndCharacteristics();

        const services = await connected.services();
        let chosen = null;
        for (const service of services) {
          let characteristics = [];
          try {
            characteristics = await service.characteristics();
          } catch {
            characteristics = [];
          }
          for (const characteristic of characteristics) {
            const writableWithout = Boolean(characteristic.isWritableWithoutResponse);
            const writableWith = Boolean(characteristic.isWritableWithResponse);
            if (!writableWithout && !writableWith) {
              continue;
            }
            const uuid = String(characteristic.uuid).toLowerCase();
            const rank = PRINTER_CHARACTERISTIC_UUIDS.indexOf(uuid);
            const score = (rank >= 0 ? 1000 - rank : 0) + (writableWithout ? 10 : 0);
            if (!chosen || score > chosen.score) {
              chosen = {
                serviceUUID: service.uuid,
                characteristicUUID: characteristic.uuid,
                writeWithoutResponse: writableWithout,
                writeWithResponse: writableWith,
                mtu: negotiatedMtu || connected.mtu || 23,
                score,
              };
            }
          }
        }
        if (!chosen) {
          throw new Error('This device has no writable characteristic. Pick a thermal printer.');
        }

        const connection = {device: connected, ...chosen};
        connRef.current = connection;
        connected.onDisconnected(() => {
          if (connRef.current === connection) {
            connRef.current = null;
          }
          setDevice(null);
          setStatus('idle');
        });
        setDevice({
          id: connected.id,
          name: connected.localName || connected.name || 'BLE Printer',
          characteristic: String(chosen.characteristicUUID).toLowerCase(),
          service: String(chosen.serviceUUID).toLowerCase(),
          mtu: connection.mtu,
          chunkSize: chosen.writeWithoutResponse ? Math.max(20, Math.min(128, connection.mtu - 3)) : 20,
        });
        setStatus('connected');
        return true;
      } catch (connectError) {
        setError(connectError?.message || 'Could not connect to the printer.');
        setStatus('idle');
        try {
          await manager.cancelDeviceConnection(deviceId);
        } catch {}
        return false;
      }
    },
    [stopScan],
  );

  const disconnect = useCallback(async () => {
    const connection = connRef.current;
    connRef.current = null;
    setDevice(null);
    setStatus('idle');
    if (connection?.device) {
      try {
        await connection.device.cancelConnection();
      } catch {}
    }
  }, []);

  const printBytes = useCallback(async bytes => {
    const connection = connRef.current;
    if (!connection) {
      setError('No printer connected. Open Printers and connect first.');
      return false;
    }
    if (!bytes || !bytes.length) {
      return false;
    }
    setPrinting(true);
    setError(null);
    try {
      let useWithoutResponse = connection.writeWithoutResponse;
      let offset = 0;
      while (offset < bytes.length) {
        const chunkSize = useWithoutResponse ? Math.max(20, Math.min(128, (connection.mtu || 23) - 3)) : 20;
        const chunk = bytes.slice(offset, offset + chunkSize);
        const base64 = bytesToBase64(chunk);
        try {
          if (useWithoutResponse) {
            await connection.device.writeCharacteristicWithoutResponseForService(
              connection.serviceUUID,
              connection.characteristicUUID,
              base64,
            );
          } else {
            await connection.device.writeCharacteristicWithResponseForService(
              connection.serviceUUID,
              connection.characteristicUUID,
              base64,
            );
          }
        } catch (writeError) {
          if (useWithoutResponse && connection.writeWithResponse) {
            // Some printer firmwares advertise write-without-response but only
            // acknowledge with-response writes. Switch mid-stream and retry.
            useWithoutResponse = false;
            connection.writeWithoutResponse = false;
            await connection.device.writeCharacteristicWithResponseForService(
              connection.serviceUUID,
              connection.characteristicUUID,
              base64,
            );
          } else {
            throw writeError;
          }
        }
        offset += chunk.length;
        await sleep(useWithoutResponse ? 24 : 12);
      }
      setLastPrintAt(Date.now());
      return true;
    } catch (printError) {
      setError(printError?.message || 'Printing failed.');
      return false;
    } finally {
      setPrinting(false);
    }
  }, []);

  const printReceipt = useCallback(
    async fields => {
      const bytes = buildReceipt({...fields, width: 32});
      return printBytes(bytes);
    },
    [printBytes],
  );

  const printTest = useCallback(async () => {
    const bytes = buildTestReceipt({printerName: device?.name, width: 32});
    return printBytes(bytes);
  }, [device, printBytes]);

  const clearError = useCallback(() => setError(null), []);

  return useMemo(
    () => ({
      bluetoothState,
      status,
      scanning: status === 'scanning',
      connecting: status === 'connecting',
      connected: status === 'connected',
      devices,
      device,
      error,
      printing,
      lastPrintAt,
      startScan,
      stopScan,
      connect,
      disconnect,
      printBytes,
      printReceipt,
      printTest,
      clearError,
    }),
    [
      bluetoothState,
      status,
      devices,
      device,
      error,
      printing,
      lastPrintAt,
      startScan,
      stopScan,
      connect,
      disconnect,
      printBytes,
      printReceipt,
      printTest,
      clearError,
    ],
  );
}
