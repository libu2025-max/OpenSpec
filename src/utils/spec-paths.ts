import { existsSync, readdirSync } from 'fs';
import { promises as fs } from 'fs';
import path from 'path';

export interface SpecFile {
  id: string;
  path: string;
}

const SPEC_FILE_NAME = 'spec.md';

export function normalizeSpecId(specId: string): string {
  const raw = specId.trim().replace(/\\/g, '/');
  const trimmed = raw.replace(/^\/+|\/+$/g, '');

  if (!trimmed) {
    throw new Error('Spec id cannot be empty');
  }

  const segments = trimmed.split('/');
  for (const segment of segments) {
    if (!segment || segment === '.' || segment === '..' || segment.startsWith('.')) {
      throw new Error(`Invalid spec id '${specId}'`);
    }
  }

  return segments.join('/');
}

export function resolveSpecPath(specsDir: string, specId: string): string {
  const normalizedId = normalizeSpecId(specId);
  const target = path.resolve(specsDir, ...normalizedId.split('/'), SPEC_FILE_NAME);
  ensureInsideDirectory(specsDir, target, specId);
  return target;
}

export function specIdFromSpecFile(specsDir: string, specFile: string): string {
  const resolvedSpecsDir = path.resolve(specsDir);
  const resolvedSpecDir = path.dirname(path.resolve(specFile));
  ensureInsideDirectory(resolvedSpecsDir, resolvedSpecDir, specFile);

  const relativeDir = path.relative(resolvedSpecsDir, resolvedSpecDir).replace(/\\/g, '/');
  return normalizeSpecId(relativeDir);
}

export async function findSpecFiles(specsDir: string): Promise<SpecFile[]> {
  const resolvedSpecsDir = path.resolve(specsDir);
  const results: SpecFile[] = [];
  await walkSpecFiles(resolvedSpecsDir, [], results);
  return results.sort((a, b) => a.id.localeCompare(b.id));
}

export function findSpecFilesSync(specsDir: string): SpecFile[] {
  const resolvedSpecsDir = path.resolve(specsDir);
  const results: SpecFile[] = [];
  walkSpecFilesSync(resolvedSpecsDir, [], results);
  return results.sort((a, b) => a.id.localeCompare(b.id));
}

export function formatSpecLocation(specId: string, root: 'specs' | 'changes' = 'specs'): string {
  const normalizedId = normalizeSpecId(specId);
  return root === 'specs'
    ? `openspec/specs/${normalizedId}/spec.md`
    : `openspec/changes/<change>/specs/${normalizedId}/spec.md`;
}

function ensureInsideDirectory(rootDir: string, targetPath: string, label: string): void {
  const root = path.resolve(rootDir);
  const target = path.resolve(targetPath);
  const relative = path.relative(root, target);

  if (relative.startsWith('..') || path.isAbsolute(relative)) {
    throw new Error(`Invalid spec path '${label}'`);
  }
}

async function walkSpecFiles(currentDir: string, idParts: string[], results: SpecFile[]): Promise<void> {
  let entries;
  try {
    entries = await fs.readdir(currentDir, { withFileTypes: true });
  } catch {
    return;
  }

  if (idParts.length > 0 && entries.some(entry => entry.isFile() && entry.name === SPEC_FILE_NAME)) {
    const id = idParts.join('/');
    results.push({ id, path: path.join(currentDir, SPEC_FILE_NAME) });
  }

  const childDirs = entries
    .filter(entry => entry.isDirectory() && !entry.name.startsWith('.'))
    .sort((a, b) => a.name.localeCompare(b.name));

  for (const entry of childDirs) {
    await walkSpecFiles(path.join(currentDir, entry.name), [...idParts, entry.name], results);
  }
}

function walkSpecFilesSync(currentDir: string, idParts: string[], results: SpecFile[]): void {
  let entries;
  try {
    entries = readdirSync(currentDir, { withFileTypes: true });
  } catch {
    return;
  }

  if (idParts.length > 0 && entries.some(entry => entry.isFile() && entry.name === SPEC_FILE_NAME)) {
    const id = idParts.join('/');
    const specPath = path.join(currentDir, SPEC_FILE_NAME);
    if (existsSync(specPath)) {
      results.push({ id, path: specPath });
    }
  }

  const childDirs = entries
    .filter(entry => entry.isDirectory() && !entry.name.startsWith('.'))
    .sort((a, b) => a.name.localeCompare(b.name));

  for (const entry of childDirs) {
    walkSpecFilesSync(path.join(currentDir, entry.name), [...idParts, entry.name], results);
  }
}
