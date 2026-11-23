import fs from 'fs';
import path from 'path';
import { execSync } from 'child_process';

export interface DiscoveryResult {
  binaryPath: string;
  resolvedBy: 'SSCOPE_BINARY_PATH' | 'SSCOPE_PROJECT_ROOT' | 'PATH';
}

function isExecutable(filePath: string): boolean {
  try {
    fs.accessSync(filePath, fs.constants.X_OK);
    const stat = fs.statSync(filePath);
    return stat.isFile();
  } catch {
    return false;
  }
}

function resolveFromPath(name: string): string | null {
  try {
    const result = execSync(`which ${name}`, { encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }).trim();
    if (result && isExecutable(result)) return result;
  } catch {
    // not on PATH
  }
  return null;
}

export function discoverBinary(): DiscoveryResult {
  // Step 1: SSCOPE_BINARY_PATH env var
  const envPath = process.env.SSCOPE_BINARY_PATH;
  if (envPath) {
    if (!path.isAbsolute(envPath)) {
      throw new Error(
        `SSCOPE_BINARY_PATH must be an absolute path, got: ${envPath}`
      );
    }
    if (!isExecutable(envPath)) {
      throw new Error(
        `SSCOPE_BINARY_PATH is set but is not an executable file: ${envPath}`
      );
    }
    return { binaryPath: envPath, resolvedBy: 'SSCOPE_BINARY_PATH' };
  }

  // Step 2: <SSCOPE_PROJECT_ROOT>/agent/build/sscope
  const projectRoot = process.env.SSCOPE_PROJECT_ROOT;
  if (projectRoot) {
    const candidate = path.join(projectRoot, 'agent', 'build', 'sscope');
    if (isExecutable(candidate)) {
      return { binaryPath: candidate, resolvedBy: 'SSCOPE_PROJECT_ROOT' };
    }
  }

  // Step 3: sscope on $PATH
  const pathResolved = resolveFromPath('sscope');
  if (pathResolved) {
    return { binaryPath: pathResolved, resolvedBy: 'PATH' };
  }

  throw new Error(
    'sscope binary not found.\n' +
    '  Option 1: Set SSCOPE_BINARY_PATH=/absolute/path/to/sscope\n' +
    '  Option 2: Set SSCOPE_PROJECT_ROOT=/path/to/project (binary at agent/build/sscope)\n' +
    '  Option 3: Build the agent:\n' +
    '    cmake -S agent -B agent/build -DCMAKE_BUILD_TYPE=Release\n' +
    '    cmake --build agent/build\n' +
    '  Option 4: Ensure sscope is on your PATH'
  );
}
