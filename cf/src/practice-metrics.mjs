// Both the production Durable Object and the local server run the same queries.
export function practiceApi(exec,method,device,event,now=new Date(),selectedDay=null) {
  if (method!=='GET' && method!=='POST') return {status:405};
  if (method==='POST' && (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(device||'') || !['open','strike','hall'].includes(event))) return {status:400};
  const today=now.toISOString().slice(0,10);
  const day=method==='GET' && selectedDay?selectedDay:today;
  const oldest=new Date(now.getTime()-30*86400000).toISOString().slice(0,10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || day<oldest || day>today || !Number.isFinite(Date.parse(day)) || new Date(day).toISOString().slice(0,10)!==day) return {status:400};
  const yesterday=new Date(Date.parse(day)-86400000).toISOString().slice(0,10);
  exec('CREATE TABLE IF NOT EXISTS practice_day (day TEXT, device TEXT, hit INTEGER DEFAULT 0, hall INTEGER DEFAULT 0, PRIMARY KEY(day,device))');
  exec('DELETE FROM practice_day WHERE day < ?',new Date(now.getTime()-31*86400000).toISOString().slice(0,10));
  if (method==='POST') {
    if (event==='hall') exec('UPDATE practice_day SET hall=1 WHERE day=? AND device=? AND hit=1',day,device);
    else exec('INSERT INTO practice_day(day,device,hit) VALUES(?,?,?) ON CONFLICT(day,device) DO UPDATE SET hit=max(hit,excluded.hit)',day,device,Number(event==='strike'));
    return {status:204};
  }
  const [totals]=exec('SELECT count(*) AS opened,coalesce(sum(hit),0) AS struck,coalesce(sum(hall),0) AS arrived FROM practice_day WHERE day=?',day);
  const [cohort]=exec('SELECT count(*) AS previous,coalesce(sum(coalesce(t.hit,0)),0) AS returned FROM practice_day y LEFT JOIN practice_day t ON t.device=y.device AND t.day=? WHERE y.day=? AND y.hit=1',day,yesterday);
  return {status:200,body:{day,...totals,...cohort}};
}
