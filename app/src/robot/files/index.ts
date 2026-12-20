// The robot files service in use (robot/files/types.ts; plan item 12 P1): the Kinetic server's endpoints unless
// setRobotFiles set another (tests, and the FRC service in plan S16).
import { kineticRobotFiles } from './kinetic';
import type { RobotFiles } from './types';

export type { RobotFiles, RobotFilesInit } from './types';

let current: RobotFiles = kineticRobotFiles;

/** The robot files service in use. */
export function robotFiles(): RobotFiles {
  return current;
}

/** Replaces the robot files service (null = the Kinetic one); returns a function that puts the previous one back. */
export function setRobotFiles(next: RobotFiles | null): () => void {
  const prev = current;
  current = next ?? kineticRobotFiles;
  return () => {
    current = prev;
  };
}
