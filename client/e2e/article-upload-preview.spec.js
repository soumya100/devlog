import { test, expect } from '@playwright/test';

// Valid 16x8 opaque blue PNG (all chunk CRCs checked). The previous fixture
// had an invalid IDAT checksum and was rejected by createImageBitmap.
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAABAAAAAICAYAAADwdn+XAAAAGElEQVR4nGPUqDjxn4ECwESJ5lEDBosBAOxQAneCudvdAAAAAElFTkSuQmCC','base64');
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

test('cover selection stays local until explicit draft save, then sends compressed-ready data with the draft',async({page})=>{
  let writes=0, standaloneUploads=0;
  let submitted;
  await page.route('**/api/v1/**',async route=>{
    const path=new URL(route.request().url()).pathname;
    const method=route.request().method();
    if(path.endsWith('/auth/csrf'))return route.fulfill({json:{success:true,data:{csrfToken:'a'.repeat(64)}}});
    if(path.endsWith('/auth/me'))return route.fulfill({json:{success:true,data:{user:{_id:'fixture',username:'writer',role:'USER'}}}});
    if(path.endsWith('/uploads/image')){standaloneUploads++;return route.fulfill({status:201,json:{success:true,data:{url:hosted}}});}
    if(path.endsWith('/drafts')&&method==='POST'){
      writes++;
      submitted=route.request().postDataJSON();
      return route.fulfill({status:201,json:{success:true,data:{...submitted,coverDataUrl:undefined,coverImage:hosted,_id:'fixture-draft',revision:0,author:{_id:'fixture'}}}});
    }
    if(path.endsWith('/drafts/fixture-draft'))return route.fulfill({json:{success:true,data:{...submitted,coverDataUrl:undefined,coverImage:hosted,_id:'fixture-draft',revision:0,author:{_id:'fixture'}}}});
    return route.fulfill({json:{success:true,data:[]}});
  });
  await page.route(hosted,route=>route.fulfill({contentType:'image/png',body:png}));
  await page.goto('/posts/new');
  await expect(page.getByRole('heading',{name:'Start a draft'})).toBeVisible();
  const input=page.getByLabel('Choose article cover file');
  await input.setInputFiles({name:'diagram.png',mimeType:'image/png',buffer:png});
  const preview=page.getByRole('img',{name:'Article cover preview'});
  await expect(preview).toBeVisible();
  await expect(preview).toHaveAttribute('data-preview-ready','true');
  expect(await preview.evaluate(canvas=>({width:canvas.width,height:canvas.height,pixel:Array.from(canvas.getContext('2d').getImageData(0,0,1,1).data)}))).toEqual({width:16,height:8,pixel:[40,120,200,255]});
  await page.getByRole('button',{name:'Remove',exact:true}).click();
  expect(standaloneUploads).toBe(0);
  expect(writes).toBe(0);
  await input.setInputFiles({name:'diagram.png',mimeType:'image/png',buffer:png});
  await page.getByRole('textbox',{name:'Article title'}).fill('Deferred cover');
  await page.getByRole('textbox',{name:'Article content'}).fill('Article with a selected local image.');
  await expect(page.getByText('Cover changes pending — use Save draft')).toBeVisible();
  expect(writes).toBe(0);
  await page.getByRole('button',{name:'Save draft',exact:true}).click();
  await expect.poll(()=>writes).toBe(1);
  expect(submitted.coverDataUrl).toMatch(/^data:image\/(png|webp);base64,/);
  expect(standaloneUploads).toBe(0);
});
