// Builds mock API responses shaped like Open-Meteo / NWS, for offline testing.
function rng(seed){ let s=seed; return ()=>{ s=(s*16807)%2147483647; return (s-1)/2147483646; }; }
function localTimes(days, past=0){ const out=[]; const now=new Date(); const f=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Los_Angeles',year:'numeric',month:'2-digit',day:'2-digit'}); const d0=f.format(now); const base=new Date(new Date(d0+'T00:00:00Z').getTime()-past*86400e3); for(let h=0;h<days*24;h++){ const t=new Date(base.getTime()+h*3600e3).toISOString().slice(0,16); out.push(t);} return out; }
const storms=[[1.2,1.0],[2.0,0.6],[4.5,0.3],[8.5,0.8],[12,0.5],[19,0.6],[26,0.5],[31,0.7]]; // [dayCenter, in/hr-ish peak liquid/10]
function precipAt(dh, r, jitter){ let p=0; for(const [c,a] of storms){ const cc=c+jitter*(r()-0.5)*(c/6); const w=0.6; p+=a*0.1*Math.exp(-((dh-cc)**2)/(2*w*w)); } return Math.max(0,p*(0.7+0.6*r())); }
function tempAt(dh, elevFt, r){ return 30 + 6*Math.sin(dh*0.9) - 3.5*(elevFt-6200)/1000 + 3*Math.sin(dh*6.28) + (r()-0.5)*3; }
function clamp01(x){ return Math.max(0,Math.min(1,x)); }
function det(models, elevs, past=0){
  const time=localTimes(16+past, past);
  return elevs.map((em,li)=>{ const elevFt=em*3.28084; const hourly={time}, units={time:'iso8601'};
    models.forEach((m,mi)=>{ const r=rng(100+mi); const horizon = m==='icon_seamless'?7.5*24:16*24;
      const T=[],P=[],F=[],G=[],W=[];
      time.forEach((t,i)=>{ const dh=i/24-past; if(i>=horizon+past*24){T.push(null);P.push(null);F.push(null);G.push(null);W.push(null);return;}
        const rr=rng(100+mi*7+i); T.push(+tempAt(dh,elevFt,rr).toFixed(1)); P.push(+precipAt(dh,rng(5+mi*13+i),mi+1).toFixed(3));
        F.push(Math.round((1700+400*Math.sin(dh*0.9))+ (rr()-0.5)*100)); G.push(+(20+25*Math.abs(Math.sin(dh*0.7))+rr()*10).toFixed(1)); W.push(+(8+14*Math.abs(Math.sin(dh*0.7))).toFixed(1)); });
      const k=(v)=>models.length>1?`${v}_${m}`:v;
      hourly[k('temperature_2m')]=T; units[k('temperature_2m')]='°F';
      hourly[k('precipitation')]=P; units[k('precipitation')]='inch';
      hourly[k('freezing_level_height')]=F; units[k('freezing_level_height')]='m';
      hourly[k('wind_gusts_10m')]=G; units[k('wind_gusts_10m')]='mp/h';
      hourly[k('wind_speed_10m')]=W; units[k('wind_speed_10m')]='mp/h';
      hourly[k('relative_humidity_2m')]=time.map((t,i)=>Math.round(70+25*Math.abs(Math.sin(i/24*0.9)))); units[k('relative_humidity_2m')]='%';
      hourly[k('wind_direction_10m')]=time.map((t,i)=>Math.round((200+60*Math.sin(i/24*0.6)+mi*5+360)%360)); units[k('wind_direction_10m')]='°';
      hourly[k('cloud_cover')]=time.map((t,i)=>{ const dh=i/24-past; return Math.round(100*clamp01((precipAt(dh,rng(5+mi*13+i),mi+1)*800 + (Math.sin(dh*1.3)>0.3?10:60))/100)); }); units[k('cloud_cover')]='%';
    });
    return {latitude:45.33,longitude:-121.67,elevation:em,timezone:'America/Los_Angeles',hourly_units:units,hourly};
  });
}
function upper(){ const time=localTimes(16); const w8=[],w7=[],z8=[],z7=[]; time.forEach((t,i)=>{const dh=i/24; w8.push(+(15+20*Math.abs(Math.sin(dh*0.7))).toFixed(1)); w7.push(+(25+30*Math.abs(Math.sin(dh*0.7))).toFixed(1)); z8.push(1460); z7.push(3010);});
  return {hourly_units:{time:'iso8601',wind_speed_850hPa:'mp/h',wind_speed_700hPa:'mp/h',geopotential_height_850hPa:'m',geopotential_height_700hPa:'m'},hourly:{time,wind_speed_850hPa:w8,wind_speed_700hPa:w7,geopotential_height_850hPa:z8,geopotential_height_700hPa:z7}}; }
function ens(n, days){ const time=localTimes(days); const hourly={time}, units={time:'iso8601'};
  for(let m=0;m<n;m++){ const sfx=m===0?'':`_member${String(m).padStart(2,'0')}`; const T=[],P=[],F=[],G=[];
    time.forEach((t,i)=>{ const dh=i/24; const r=rng(1000+m*97+i); const jit=(m+1)*0.7; T.push(+(tempAt(dh,6200,r)+(r()-0.5)*dh*0.4).toFixed(1)); P.push(+precipAt(dh,rng(77+m*31+Math.floor(i/6)),jit+dh*0.3).toFixed(3)); F.push(1700); G.push(30);});
    for(const [v,a,u] of [['temperature_2m',T,'°F'],['precipitation',P,'inch'],['freezing_level_height',F,'m'],['wind_gusts_10m',G,'mp/h']]){ hourly[v+sfx]=a; units[v+sfx]=u; } }
  return {hourly_units:units,hourly}; }
function nwsGrid(){ const now=new Date(); const start=new Date(Math.floor(now.getTime()/3600e3)*3600e3);
  const vals=[],sl=[]; for(let k=0;k<12;k++){ const t=new Date(start.getTime()+k*6*3600e3); vals.push({validTime:t.toISOString().replace('.000Z','+00:00')+'/PT6H', value: k<6? 40+k*5 : 0}); }
  for(let k=0;k<28;k++){ const t=new Date(start.getTime()+k*6*3600e3); sl.push({validTime:t.toISOString().replace('.000Z','+00:00')+'/PT6H', value:1300+k*10}); }
  return {properties:{elevation:{unitCode:'wmoUnit:m',value:1700},snowfallAmount:{uom:'wmoUnit:mm',values:vals},snowLevel:{uom:'wmoUnit:m',values:sl}}}; }
function times1(){ return localTimes(1); }
module.exports={det,upper,ens,nwsGrid,times1};
