import fs from 'fs';
import os from 'os';
import path from 'path';
import { discoverBinary } from '../discovery';

const FIXTURES = path.resolve(__dirname, '../../test-fixtures');
const SUCCESS_BIN = path.join(FIXTURES, 'sscope-success.sh');

describe('discoverBinary', () => {
  let originalEnv: NodeJS.ProcessEnv;

  beforeEach(() => {
    originalEnv = { ...process.env };
    delete process.env.SSCOPE_BINARY_PATH;
    delete process.env.SSCOPE_PROJECT_ROOT;
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  describe('Step 1: SSCOPE_BINARY_PATH', () => {
    it('resolves when SSCOPE_BINARY_PATH points to an executable', () => {
      process.env.SSCOPE_BINARY_PATH = SUCCESS_BIN;
      const result = discoverBinary();
      expect(result.binaryPath).toBe(SUCCESS_BIN);
      expect(result.resolvedBy).toBe('SSCOPE_BINARY_PATH');
    });

    it('throws if SSCOPE_BINARY_PATH is not absolute', () => {
      process.env.SSCOPE_BINARY_PATH = 'relative/path/sscope';
      expect(() => discoverBinary()).toThrow('must be an absolute path');
    });

    it('throws if SSCOPE_BINARY_PATH path does not exist', () => {
      process.env.SSCOPE_BINARY_PATH = '/does/not/exist/sscope';
      expect(() => discoverBinary()).toThrow('not an executable file');
    });

    it('throws if SSCOPE_BINARY_PATH points to a directory', () => {
      process.env.SSCOPE_BINARY_PATH = os.tmpdir();
      expect(() => discoverBinary()).toThrow('not an executable file');
    });
  });

  describe('Step 2: SSCOPE_PROJECT_ROOT', () => {
    let tmpDir: string;
    let fakeBinary: string;

    beforeEach(() => {
      tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sscope-test-'));
      const buildDir = path.join(tmpDir, 'agent', 'build');
      fs.mkdirSync(buildDir, { recursive: true });
      fakeBinary = path.join(buildDir, 'sscope');
      fs.copyFileSync(SUCCESS_BIN, fakeBinary);
      fs.chmodSync(fakeBinary, 0o755);
    });

    afterEach(() => {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    });

    it('resolves agent/build/sscope under SSCOPE_PROJECT_ROOT', () => {
      process.env.SSCOPE_PROJECT_ROOT = tmpDir;
      const result = discoverBinary();
      expect(result.binaryPath).toBe(fakeBinary);
      expect(result.resolvedBy).toBe('SSCOPE_PROJECT_ROOT');
    });

    it('falls through to PATH if agent/build/sscope does not exist under root', () => {
      const emptyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'empty-'));
      process.env.SSCOPE_PROJECT_ROOT = emptyDir;
      // No PATH sscope either — should throw
      const originalPath = process.env.PATH;
      process.env.PATH = '';
      try {
        expect(() => discoverBinary()).toThrow('sscope binary not found');
      } finally {
        process.env.PATH = originalPath;
        fs.rmSync(emptyDir, { recursive: true, force: true });
      }
    });
  });

  describe('Step 3: PATH', () => {
    it('throws when binary is not found on PATH', () => {
      const originalPath = process.env.PATH;
      process.env.PATH = '';
      try {
        expect(() => discoverBinary()).toThrow('sscope binary not found');
      } finally {
        process.env.PATH = originalPath;
      }
    });
  });

  describe('error messages', () => {
    it('error includes actionable remediation steps', () => {
      const originalPath = process.env.PATH;
      process.env.PATH = '';
      try {
        expect(() => discoverBinary()).toThrow('cmake');
      } finally {
        process.env.PATH = originalPath;
      }
    });
  });
});
