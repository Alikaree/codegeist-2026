'use strict';
/**
 * PulseGuard demo dataset: firmware 2.4.0 of a wearable ECG patch
 * (software of a Class IIa medical device). Intentionally contains the
 * typical audit findings so the release gate shows BLOCKED at first.
 *
 * ref    – local id used for links
 * kind   – requirement | risk | verification
 * done   – move to a done status after creation
 * labels – extra labels (safety, result-failed ...)
 */
const VERSION = '2.4.0';

const ITEMS = [
  // Requirements
  { ref: 'R1', kind: 'requirement', labels: ['safety'], done: true, summary: 'Detect atrial fibrillation episodes lasting 30 s or more with at least 95% sensitivity', text: 'The AF detector shall flag atrial fibrillation episodes of 30 s or longer with sensitivity >= 95% and PPV >= 90% on the validation set.' },
  { ref: 'R2', kind: 'requirement', labels: ['safety'], done: true, summary: 'Raise a high-priority alarm within 10 s when heart rate is below 40 or above 180 bpm', text: 'The device shall raise a high-priority alarm on the paired phone within 10 s of a sustained heart rate < 40 bpm or > 180 bpm.' },
  { ref: 'R3', kind: 'requirement', labels: [], done: true, summary: 'Encrypt all Bluetooth LE data transmission with AES-128', text: 'All ECG and event data sent over BLE shall be encrypted with AES-128 (LE Secure Connections).' },
  { ref: 'R4', kind: 'requirement', labels: ['safety'], done: true, summary: 'Warn the user when battery charge falls below 15%', text: 'The app shall show a persistent low-battery warning when the patch battery is below 15%, at least 4 h before shutdown.' },
  { ref: 'R5', kind: 'requirement', labels: [], done: true, summary: 'Buffer 14 days of ECG data on the patch while the phone is disconnected', text: 'When the phone is out of range, the patch shall store up to 14 days of ECG data and upload it when the connection returns.' },
  { ref: 'R6', kind: 'requirement', labels: ['safety'], done: true, summary: 'Detect electrode lead-off (poor skin contact) within 5 s', text: 'The firmware shall detect lead-off within 5 s and notify the user to re-apply the patch.' },
  { ref: 'R7', kind: 'requirement', labels: [], done: false, summary: 'Show the AI rhythm classification with a confidence score in the app', text: 'The app shall display the rhythm class predicted by the on-device model with its confidence score (0-100%).' },
  { ref: 'R8', kind: 'requirement', labels: [], done: true, summary: 'Log every alarm event with a timestamp for post-market surveillance', text: 'Each alarm shall be logged with UTC timestamp, type and acknowledgement time and exported in the weekly PMS report.' },
  // Risks (ISO 14971 hazard analysis items)
  { ref: 'H1', kind: 'risk', labels: [], done: true, summary: 'H-01 Missed AF detection caused by motion artifacts', text: 'Hazard: undetected AF delays treatment. Control: motion-artifact filter + accelerometer gating. Residual risk: acceptable.' },
  { ref: 'H2', kind: 'risk', labels: [], done: true, summary: 'H-02 Delayed alarm for bradycardia or tachycardia', text: 'Hazard: delayed alarm. Control: alarm pipeline watchdog, end-to-end latency budget 10 s. Residual risk: acceptable.' },
  { ref: 'H3', kind: 'risk', labels: [], done: false, progress: true, summary: 'H-03 Battery depletion causes silent loss of monitoring', text: 'Hazard: monitoring stops without the user noticing. Control under implementation: early low-battery warning + shutdown notice.' },
  { ref: 'H4', kind: 'risk', labels: [], done: true, summary: 'H-04 Unauthorised access to patient ECG data over BLE', text: 'Hazard: privacy breach. Control: LE Secure Connections pairing + AES-128. Residual risk: acceptable.' },
  // Verification (test cases)
  { ref: 'V1', kind: 'verification', labels: [], done: true, summary: 'VT-101 AF detection sensitivity on MIT-BIH AF database', text: 'Run the AF detector on the MIT-BIH AF database. Pass: sensitivity >= 95%, PPV >= 90%. Result: 96.8% / 93.1%.' },
  { ref: 'V2', kind: 'verification', labels: [], done: true, summary: 'VT-102 Alarm latency for HR < 40 and HR > 180 bpm', text: 'Simulate HR 35 bpm and 190 bpm with an ECG simulator. Pass: alarm on phone within 10 s. Result: 6.2 s / 5.8 s.' },
  { ref: 'V3', kind: 'verification', labels: [], done: true, summary: 'VT-103 BLE traffic capture shows encrypted payloads only', text: 'Capture BLE traffic with a sniffer during a 1 h session. Pass: no plaintext ECG samples.' },
  { ref: 'V4', kind: 'verification', labels: ['result-failed'], done: false, summary: 'VT-104 Low-battery warning appears at 15% charge', text: 'Drain the battery under load. Pass: warning at 15%. Result: FAILED, warning appeared at 9% (fuel-gauge calibration).' },
  { ref: 'V6', kind: 'verification', labels: [], done: true, summary: 'VT-106 Lead-off detection time with electrode removed', text: 'Remove one electrode during recording. Pass: user notified within 5 s. Result: 2.4 s.' },
  { ref: 'V7', kind: 'verification', labels: [], done: false, summary: 'VT-107 Rhythm class and confidence shown in app', text: 'Replay 20 labelled ECG strips. Pass: class and confidence displayed for each strip.' },
  { ref: 'V8', kind: 'verification', labels: [], done: true, summary: 'VT-108 Alarm events appear in the PMS export', text: 'Trigger 10 alarms. Pass: all 10 events in the weekly export with timestamps.' },
];

// Trace links (requirement -> risk / verification). R5 has no verification,
// R6 has no risk analysis, R4 has a failed test and an open risk, R7 is not
// implemented and its test has not been run.
const LINKS = [
  ['R1', 'H1'], ['R1', 'V1'],
  ['R2', 'H2'], ['R2', 'V2'],
  ['R3', 'H4'], ['R3', 'V3'],
  ['R4', 'H3'], ['R4', 'V4'],
  ['R6', 'V6'],
  ['R7', 'V7'],
  ['R8', 'V8'],
];

// After verification, R2's requirement text is edited (alarm threshold
// tightened) -> VT-102 evidence becomes suspect.
const POST_VERIFICATION_EDIT = {
  ref: 'R2',
  text: 'The device shall raise a high-priority alarm on the paired phone within 5 s of a sustained heart rate < 40 bpm or > 180 bpm. (Changed from 10 s after clinical review CR-17.)',
};

const LABEL_FOR_KIND = { requirement: 'requirement', risk: 'risk', verification: 'verification' };

module.exports = { VERSION, ITEMS, LINKS, POST_VERIFICATION_EDIT, LABEL_FOR_KIND };
