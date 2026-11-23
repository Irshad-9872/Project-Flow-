import {spawn} from 'node:child_process';
if(process.env.APP_ENV!=='test'||!process.env.PG_DUMP_CONTAINER?.startsWith('projectflow-tests-'))throw new Error('This helper only operates on the disposable test stack');
const child=spawn('docker',['exec','-i','-e','PGPASSWORD',process.env.PG_DUMP_CONTAINER,'pg_dump',...process.argv.slice(2)],{stdio:'inherit'});child.on('error',()=>process.exit(1));child.on('exit',code=>process.exit(code??1));
