const { test, expect } = require('@playwright/test');
const fs = require('node:fs');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname, '../../bookmarklet/install.html'), 'utf8');
const parser = source.slice(source.indexOf('function parseSectionsHTML('), source.indexOf('const captured={}'));
const section = (days, times, rooms) => '<h4 id="TEST 101">TEST 101 - Example</h4><table><tr>' + ['001','12345',days,times,rooms,'Open','30','10','Example','Face-to-Face','3','',''].map(c=>`<td>${c}</td>`).join('') + '</tr></table>';
test('meeting lines preserve different times, rooms and empty slots', async ({ page }) => {
  const cases = [
    section('M<br>W','6:00 PM - 7:20 PM<br>6:00 PM - 7:20 PM','KUPF 108<br>KUPF 108'),
    section('W<br>W','8:30 AM - 10:35 AM<br>10:45 AM - 12:50 PM','WEST LECT 2<br>CAMP 236G'),
    section('M<br>W','TBA<br>8:30 AM - 9:50 AM','<br>WEST LECT 1'),
  ];
  const rows = await page.evaluate(({parser,cases})=>{const term='202710';const parse=eval('('+parser+')');return cases.map(x=>parse(x));},{parser,cases});
  expect(rows[0].map(r=>[r.DAYS,r.TIMES,r.LOCATION])).toEqual([['M','6:00 PM - 7:20 PM','KUPF 108'],['W','6:00 PM - 7:20 PM','KUPF 108']]);
  expect(rows[1].map(r=>[r.DAYS,r.TIMES,r.LOCATION])).toEqual([['W','8:30 AM - 10:35 AM','WEST LECT 2'],['W','10:45 AM - 12:50 PM','CAMP 236G']]);
  expect(rows[2].map(r=>r.LOCATION)).toEqual(['','WEST LECT 1']);
});
test('ambiguous meeting columns stop extraction', async ({page})=>{
  const html=section('M<br>W','1:00 PM - 2:00 PM<br>2:00 PM - 3:00 PM<br>3:00 PM - 4:00 PM','CKB 101');
  const error=await page.evaluate(({parser,html})=>{const term='202710';try{eval('('+parser+')')(html);return null}catch(e){return e.message}},{parser,html});
  expect(error).toContain('Meeting columns do not align');
});
