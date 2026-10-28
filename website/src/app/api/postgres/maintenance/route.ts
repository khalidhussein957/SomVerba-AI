import {database} from '@/server/postgres/db';
import {response} from '@/server/postgres/http';
import {authorizeMaintenance,runMaintenance} from '@/server/postgres/maintenance';
export const runtime='nodejs';
export const maxDuration=60;
export async function POST(request:Request){return response(async()=>{authorizeMaintenance(request.headers.get('authorization'));return runMaintenance(database());});}
