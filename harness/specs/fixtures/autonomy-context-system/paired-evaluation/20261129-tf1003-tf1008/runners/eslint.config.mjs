import base from 'file:///C:/Users/27933/.codex/worktrees/tf1000-tf1001-main-20261128/ClawX/eslint.config.mjs';
const typescript=base.find(item=>item.files?.includes('**/*.{ts,tsx}'));
export default [...base,{...typescript,files:['**/*.mts']}];
