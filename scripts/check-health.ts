import { createClient } from '@supabase/supabase-js';
const url = 'https://jknddtmalsluhzmtwpfz.supabase.co';
const key = 'sb_secret_GIBoBgjIPJ6XiN8V1nu-hQ_mN6Q7JV1';
const db = createClient(url, key);
async function run() {
  const { data, error } = await db.from('app_state').select('*');
  if (error) console.error(error);
  else console.log(JSON.stringify(data, null, 2));
}
run();
