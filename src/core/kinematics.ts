/**
 * Pure TypeScript Vehicle Kinematics & Swept-Path Engine
 * Zero React or DOM dependencies — portable to Web Workers, Node, Tauri, or Electron.
 */
export {
  assignAutoReverseCusps,
  resolveAutoGearForNextPoint,
  simplifyFreehandPath,
  simulateSweptPath,
} from '../utils/kinematics';
