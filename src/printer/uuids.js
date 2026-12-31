// language: JavaScript, file: src/printer/uuids.js, target: React Native (Android / iOS)
// BLE GATT identifiers for the Goojprt-family portable thermal printers.
export const PRINTER_SERVICE_UUIDS = [
  '000018f0-0000-1000-8000-00805f9b34fb',
  '49535343-fe7d-4ae5-8fa9-9fafd205e455', // ISSC
  '0000ff00-0000-1000-8000-00805f9b34fb',
  'e7810a71-73ae-499d-8c15-faa9aef0c3f2',
  '0000fee7-0000-1000-8000-00805f9b34fb',
  '0000af06-0000-1000-8000-00805f9b34fb',
];

export const PRINTER_CHARACTERISTIC_UUIDS = [
  '00002af1-0000-1000-8000-00805f9b34fb',
  '49535343-1e4d-4bd9-ba61-07c64724f111',
  '0000ff01-0000-1000-8000-00805f9b34fb',
  'bef8d6c9-9c21-4c9e-b632-bd58c1009f9f',
];

export const PRINTER_NAME_HINTS = /(goojprt|mtp|pt-?2|pt-?8|pt-?3|printer|thermal|issc|rpp|gp-?|zywell|sprt|xprinter)/i;
