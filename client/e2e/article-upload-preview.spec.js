import { test, expect } from '@playwright/test';

const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j2ioAAAAASUVORK5CYII=','base64');
const hosted='https://res.cloudinary.com/fixture/image/upload/diagram.png';
test('new article route renders a real selected image and then its hosted image without switching tabs',async({page})=>{
  // All requests are intercepted: never create a real account, upload or draft.
  await page.route('**/api/v1/**',async route=>{
    const path=new URL(route.request().url()).pathname;
    if(path.endsWith('/auth/csrf'))return route.fulfill({json:{success:true,data:{csrfToken:'a'.repeat(64)}}});
    if(path.endsWith('/auth/me'))return route.fulfill({json:{success:true,data:{user:{_id:'fixture',username:'writer',role:'USER'}}}});
    if(path.endsWith('/uploads/image')){
      expect(route.request().headers()['x-csrf-token']).toBe('a'.repeat(64));
      await new Promise(resolve=>setTimeout(resolve,900));
      return route.fulfill({status:201,json:{success:true,data:{url:hosted}}});
    }
    return route.fulfill({json:{success:true,data:[]}});
  });
  await page.route(hosted,route=>route.fulfill({contentType:'image/png',body:png}));
  await page.goto('/posts/new');
  await expect(page.getByRole('heading',{name:'Start a draft'})).toBeVisible();
  const field=page.getByRole('textbox',{name:'Article content'});
  await field.fill('A diagram for this article.');
  await page.getByRole('button',{name:'Upload image',exact:true}).click();
  await page.getByLabel('Choose inline article image').setInputFiles({name:'diagram.png',mimeType:'image/png',buffer:png});
  const selected=page.getByRole('img',{name:'Selected inline image preview'});
  await expect(selected).toBeVisible();
  await expect.poll(()=>selected.evaluate(img=>img.naturalWidth)).toBeGreaterThan(0);
  const image=page.getByRole('region',{name:'Live article preview'}).getByRole('img',{name:'diagram'});
  await expect(image).toBeVisible();
  await expect.poll(()=>image.evaluate(img=>img.naturalWidth)).toBeGreaterThan(0);
  await expect(field).toHaveValue(/!\[diagram\]\(https:\/\/res\.cloudinary\.com/);
  await expect(page.getByRole('tab',{name:'Write'})).toHaveAttribute('aria-selected','true');
  await page.getByRole('tab',{name:'Preview'}).click();
  await expect(page.getByRole('tabpanel',{name:'Article preview'}).getByRole('img',{name:'diagram'})).toBeVisible();
});
