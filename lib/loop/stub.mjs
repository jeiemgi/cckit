// Shared stub until the child issue replaces lib/loop/<subcommand>/index.mjs (#722).
export function stubRun(name, issue) {
  return function run(argv) {
    if (argv[0] === '-h' || argv[0] === '--help') {
      console.log(`cckit loop ${name}`);
      console.log(`not built yet, coming in #${issue}`);
      return 0;
    }
    console.log(`not built yet, coming in #${issue}`);
    return 1;
  };
}
