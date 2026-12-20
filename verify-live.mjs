import {chromium} from '@playwright/test'
import {readFileSync} from 'node:fs'
const [email,pw]=readFileSync(process.env.USERPROFILE+'/STILL-login.txt','utf8').trim().split(/\r?\n/)
const b=await chromium.launch({channel:'chrome'})
try{
const p=await b.newPage()
p.on('response',r=>{if(r.url().includes('/api?')) console.log(r.url().split('?')[1].split('=')[0],r.status())})
await p.goto('https://still-music-nine.vercel.app')
await p.getByText('Settings',{exact:true}).click()
await p.getByPlaceholder('Supabase email').fill(email)
await p.getByPlaceholder('Password').fill(pw)
await p.getByText('Sign in',{exact:true}).click()
await p.locator('.row').nth(1).waitFor({timeout:12000})
for(let i=0;i<2;i++){
await p.locator('audio').evaluate(a=>a.muted=true)
await p.locator('.row .song').nth(i).click()
await p.waitForFunction(()=>document.querySelector('audio').currentTime>1,null,{timeout:15000})
console.log('playing',await p.locator('audio').evaluate(a=>a.duration))
await p.getByTitle('Pause',{exact:true}).click()
await p.locator('audio').evaluate(a=>a.currentTime=0)
}
}catch(e){console.log(e.name,e.message.split('\n')[0].slice(0,80))}finally{await b.close()}


