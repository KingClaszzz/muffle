#!/usr/bin/env node
// Runs the TypeScript CLI from any folder, so an MCP client can start `muffle mcp` by its absolute path.
import { register } from 'tsx/esm/api';

register();
await import('../src/cli/index.ts');
