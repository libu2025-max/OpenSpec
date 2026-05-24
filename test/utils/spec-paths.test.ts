import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { promises as fs } from 'fs';
import path from 'path';
import os from 'os';
import {
  findSpecFiles,
  findSpecFilesSync,
  normalizeSpecId,
  resolveSpecPath,
  specIdFromSpecFile,
} from '../../src/utils/spec-paths.js';

describe('spec path utilities', () => {
  let tempDir: string;
  let specsDir: string;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'openspec-spec-paths-'));
    specsDir = path.join(tempDir, 'openspec', 'specs');
    await fs.mkdir(path.join(specsDir, 'ftl', 'mapping', 'cache'), { recursive: true });
    await fs.mkdir(path.join(specsDir, 'ftl', 'gc'), { recursive: true });
    await fs.mkdir(path.join(specsDir, '.hidden'), { recursive: true });
    await fs.writeFile(path.join(specsDir, 'ftl', 'mapping', 'cache', 'spec.md'), 'cache');
    await fs.writeFile(path.join(specsDir, 'ftl', 'gc', 'spec.md'), 'gc');
    await fs.writeFile(path.join(specsDir, '.hidden', 'spec.md'), 'hidden');
  });

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  it('finds nested spec files and returns slash-separated ids', async () => {
    const specFiles = await findSpecFiles(specsDir);
    expect(specFiles.map(spec => spec.id)).toEqual(['ftl/gc', 'ftl/mapping/cache']);
    expect(findSpecFilesSync(specsDir).map(spec => spec.id)).toEqual(['ftl/gc', 'ftl/mapping/cache']);
  });

  it('normalizes nested ids and rejects traversal', () => {
    expect(normalizeSpecId('/ftl\\mapping/cache/')).toBe('ftl/mapping/cache');
    expect(() => normalizeSpecId('../secret')).toThrow(/Invalid spec id/);
    expect(() => normalizeSpecId('ftl/./cache')).toThrow(/Invalid spec id/);
    expect(() => normalizeSpecId('ftl/.private')).toThrow(/Invalid spec id/);
  });

  it('resolves nested ids inside the specs directory', () => {
    const resolved = resolveSpecPath(specsDir, 'ftl/mapping/cache');
    expect(resolved).toBe(path.join(specsDir, 'ftl', 'mapping', 'cache', 'spec.md'));
    expect(specIdFromSpecFile(specsDir, resolved)).toBe('ftl/mapping/cache');
  });
});
