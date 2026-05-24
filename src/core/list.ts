import { promises as fs } from 'fs';
import path from 'path';
import { getTaskProgressForChange, formatTaskStatus } from '../utils/task-progress.js';
import { MarkdownParser } from './parsers/markdown-parser.js';
import { findSpecFiles } from '../utils/spec-paths.js';

interface ChangeInfo {
  name: string;
  completedTasks: number;
  totalTasks: number;
  lastModified: Date;
}

interface ListOptions {
  sort?: 'recent' | 'name';
  json?: boolean;
}

type SpecInfo = { id: string; path: string; requirementCount: number };
type SpecTreeNode = {
  name: string;
  id: string;
  children: Map<string, SpecTreeNode>;
  spec?: SpecInfo;
};

type SpecBrowserChoice =
  | { type: 'dir'; node: SpecTreeNode }
  | { type: 'spec'; spec: SpecInfo }
  | { type: 'back' };

/**
 * Get the most recent modification time of any file in a directory (recursive).
 * Falls back to the directory's own mtime if no files are found.
 */
async function getLastModified(dirPath: string): Promise<Date> {
  let latest: Date | null = null;

  async function walk(dir: string): Promise<void> {
    const entries = await fs.readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        await walk(fullPath);
      } else {
        const stat = await fs.stat(fullPath);
        if (latest === null || stat.mtime > latest) {
          latest = stat.mtime;
        }
      }
    }
  }

  await walk(dirPath);

  // If no files found, use the directory's own modification time
  if (latest === null) {
    const dirStat = await fs.stat(dirPath);
    return dirStat.mtime;
  }

  return latest;
}

/**
 * Format a date as relative time (e.g., "2 hours ago", "3 days ago")
 */
function formatRelativeTime(date: Date): string {
  const now = new Date();
  const diffMs = now.getTime() - date.getTime();
  const diffSecs = Math.floor(diffMs / 1000);
  const diffMins = Math.floor(diffSecs / 60);
  const diffHours = Math.floor(diffMins / 60);
  const diffDays = Math.floor(diffHours / 24);

  if (diffDays > 30) {
    return date.toLocaleDateString();
  } else if (diffDays > 0) {
    return `${diffDays}d ago`;
  } else if (diffHours > 0) {
    return `${diffHours}h ago`;
  } else if (diffMins > 0) {
    return `${diffMins}m ago`;
  } else {
    return 'just now';
  }
}

export class ListCommand {
  async executeInteractive(targetPath: string = '.', options: Pick<ListOptions, 'sort'> = {}): Promise<void> {
    const { select } = await import('@inquirer/prompts');
    const mode = await select<'changes' | 'specs'>({
      message: 'What would you like to list?',
      choices: [
        { name: 'Changes', value: 'changes' },
        { name: 'Specs', value: 'specs' },
      ],
    });

    if (mode === 'changes') {
      await this.execute(targetPath, 'changes', options);
      return;
    }

    const specs = await this.getSpecs(targetPath);
    if (specs.length === 0) {
      console.log('No specs found.');
      return;
    }

    const selected = await this.selectSpecFromTree(specs, select);
    if (!selected) {
      return;
    }

    const content = await fs.readFile(selected.path, 'utf-8');
    console.log(content);
  }

  async execute(targetPath: string = '.', mode: 'changes' | 'specs' = 'changes', options: ListOptions = {}): Promise<void> {
    const { sort = 'recent', json = false } = options;

    if (mode === 'changes') {
      const changesDir = path.join(targetPath, 'openspec', 'changes');

      // Check if changes directory exists
      try {
        await fs.access(changesDir);
      } catch {
        throw new Error("No OpenSpec changes directory found. Run 'openspec init' first.");
      }

      // Get all directories in changes (excluding archive)
      const entries = await fs.readdir(changesDir, { withFileTypes: true });
      const changeDirs = entries
        .filter(entry => entry.isDirectory() && entry.name !== 'archive')
        .map(entry => entry.name);

      if (changeDirs.length === 0) {
        if (json) {
          console.log(JSON.stringify({ changes: [] }));
        } else {
          console.log('No active changes found.');
        }
        return;
      }

      // Collect information about each change
      const changes: ChangeInfo[] = [];

      for (const changeDir of changeDirs) {
        const progress = await getTaskProgressForChange(changesDir, changeDir);
        const changePath = path.join(changesDir, changeDir);
        const lastModified = await getLastModified(changePath);
        changes.push({
          name: changeDir,
          completedTasks: progress.completed,
          totalTasks: progress.total,
          lastModified
        });
      }

      // Sort by preference (default: recent first)
      if (sort === 'recent') {
        changes.sort((a, b) => b.lastModified.getTime() - a.lastModified.getTime());
      } else {
        changes.sort((a, b) => a.name.localeCompare(b.name));
      }

      // JSON output for programmatic use
      if (json) {
        const jsonOutput = changes.map(c => ({
          name: c.name,
          completedTasks: c.completedTasks,
          totalTasks: c.totalTasks,
          lastModified: c.lastModified.toISOString(),
          status: c.totalTasks === 0 ? 'no-tasks' : c.completedTasks === c.totalTasks ? 'complete' : 'in-progress'
        }));
        console.log(JSON.stringify({ changes: jsonOutput }, null, 2));
        return;
      }

      // Display results
      console.log('Changes:');
      const padding = '  ';
      const nameWidth = Math.max(...changes.map(c => c.name.length));
      for (const change of changes) {
        const paddedName = change.name.padEnd(nameWidth);
        const status = formatTaskStatus({ total: change.totalTasks, completed: change.completedTasks });
        const timeAgo = formatRelativeTime(change.lastModified);
        console.log(`${padding}${paddedName}     ${status.padEnd(12)}  ${timeAgo}`);
      }
      return;
    }

    const specs = await this.getSpecs(targetPath);
    if (specs.length === 0) {
      console.log('No specs found.');
      return;
    }

    const specSummaries = specs.map(({ id, requirementCount }) => ({ id, requirementCount }));
    if (json) {
      console.log(JSON.stringify({ specs: specSummaries }, null, 2));
      return;
    }

    console.log('Specs:');
    const padding = '  ';
    const nameWidth = Math.max(...specSummaries.map(s => s.id.length));
    for (const spec of specSummaries) {
      const padded = spec.id.padEnd(nameWidth);
      console.log(`${padding}${padded}     requirements ${spec.requirementCount}`);
    }
  }

  private async getSpecs(targetPath: string): Promise<SpecInfo[]> {
    const specsDir = path.join(targetPath, 'openspec', 'specs');
    try {
      await fs.access(specsDir);
    } catch {
      return [];
    }

    const specFiles = await findSpecFiles(specsDir);
    const specs: SpecInfo[] = [];
    for (const { id, path: specPath } of specFiles) {
      try {
        const content = await fs.readFile(specPath, 'utf-8');
        const parser = new MarkdownParser(content);
        const spec = parser.parseSpec(id);
        specs.push({ id, path: specPath, requirementCount: spec.requirements.length });
      } catch {
        // If spec cannot be read or parsed, include with 0 count
        specs.push({ id, path: specPath, requirementCount: 0 });
      }
    }

    specs.sort((a, b) => a.id.localeCompare(b.id));
    return specs;
  }

  private async selectSpecFromTree(
    specs: SpecInfo[],
    select: <T>(config: { message: string; choices: Array<{ name: string; value: T }> }) => Promise<T>
  ): Promise<SpecInfo | undefined> {
    const root = this.buildSpecTree(specs);
    let current = root;
    const stack: SpecTreeNode[] = [];

    while (true) {
      const choices = this.getSpecTreeChoices(current, stack.length > 0);
      if (choices.length === 0) {
        return undefined;
      }

      const picked = await select<SpecBrowserChoice>({
        message: current.id ? `Select under ${current.id}` : 'Select a spec area',
        choices,
      });

      if (picked.type === 'back') {
        const previous = stack.pop();
        current = previous ?? root;
        continue;
      }

      if (picked.type === 'spec') {
        return picked.spec;
      }

      const child = picked.node;
      if (child.children.size === 0 && child.spec) {
        return child.spec;
      }

      stack.push(current);
      current = child;
    }
  }

  private getSpecTreeChoices(
    node: SpecTreeNode,
    includeBack: boolean
  ): Array<{ name: string; value: SpecBrowserChoice }> {
    const choices: Array<{ name: string; value: SpecBrowserChoice }> = [];

    if (node.spec && node.children.size > 0) {
      choices.push({
        name: `Show ${node.id} (${node.spec.requirementCount} requirements)`,
        value: { type: 'spec', spec: node.spec },
      });
    }

    const childNodes = [...node.children.values()].sort((a, b) => a.name.localeCompare(b.name));
    for (const child of childNodes) {
      const hasChildren = child.children.size > 0;
      const isLeafSpec = !hasChildren && child.spec;
      choices.push({
        name: isLeafSpec
          ? `${child.name} (${child.spec!.requirementCount} requirements)`
          : `${child.name}/`,
        value: isLeafSpec
          ? { type: 'spec', spec: child.spec! }
          : { type: 'dir', node: child },
      });
    }

    if (includeBack) {
      choices.push({ name: 'Back', value: { type: 'back' } });
    }

    return choices;
  }

  private buildSpecTree(specs: SpecInfo[]): SpecTreeNode {
    const root: SpecTreeNode = { name: '', id: '', children: new Map() };

    for (const spec of specs) {
      const parts = spec.id.split('/').filter(Boolean);
      let current = root;
      const idParts: string[] = [];

      for (const part of parts) {
        idParts.push(part);
        let child = current.children.get(part);
        if (!child) {
          child = { name: part, id: idParts.join('/'), children: new Map() };
          current.children.set(part, child);
        }
        current = child;
      }

      current.spec = spec;
    }

    return root;
  }
}
