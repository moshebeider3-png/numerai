import { main } from '../../src/server/cli.js';
process.on('message', message => {
  if (message === 'stop') { process.emit('SIGINT'); process.disconnect?.(); }
});
await main();
