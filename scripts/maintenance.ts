import {runMaintenance} from '../src/lib/maintenance';
import {closeDatabase} from '../src/lib/db';
try{const result=await runMaintenance();console.log(result.status==='skipped'?'Maintenance already running; skipped':'Maintenance complete.');console.log(JSON.stringify(result));}finally{await closeDatabase();}
