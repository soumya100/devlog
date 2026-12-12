import React,{useState} from 'react';
import {render,screen,fireEvent,act} from '@testing-library/react';
import ArticleCoverField from '../components/ArticleCoverField';
import MarkdownEditor from '../components/MarkdownEditor';
import ProfileCover from '../components/ProfileCover';
import {uploadImage,validateImageFile,resolveUploadedImage,prepareImageData} from '../services/imageUpload';
import apiClient from '../api/client';

vi.mock('../api/client',()=>({default:{post:vi.fn()},API_BASE_URL:'/api/v1'}));
const hosted='https://res.cloudinary.com/example/image/upload/diagram.png';
const file=()=>new File(['fixture'],'diagram.png',{type:'image/png'});
describe('Article and profile image uploads',()=>{
  beforeEach(()=>{apiClient.post.mockReset();apiClient.post.mockResolvedValue({data:{url:hosted}});vi.stubGlobal('createImageBitmap',undefined);});
  afterEach(()=>{vi.unstubAllGlobals();vi.unstubAllEnvs();});
  test.each([{type:'image/svg+xml',size:1},{type:'image/png',size:0},{type:'image/png',size:5242881}])('rejects unsupported or invalid file %j',input=>expect(()=>validateImageFile(input)).toThrow());
  test('uploads an image to the existing authenticated API',async()=>{
    expect(await uploadImage(file())).toBe(hosted);
    expect(apiClient.post).toHaveBeenCalledWith('/uploads/image',{dataUrl:expect.stringMatching(/^data:image\/png;base64,/)});
  });
  test('optional image optimization failure falls back to the original file',async()=>{
    vi.stubGlobal('createImageBitmap',vi.fn(async()=>{throw new Error('Browser decoder failed');}));
    const original=new File(['fixture'],'image.jpg',{type:'image/jpeg'});
    expect(await uploadImage(original)).toBe(hosted);
    expect(createImageBitmap).toHaveBeenCalledOnce();
    expect(apiClient.post).toHaveBeenCalledWith('/uploads/image',{dataUrl:expect.stringMatching(/^data:image\/jpeg;base64,/)});
  });
  test('only accepts trusted storage responses',()=>{
    expect(resolveUploadedImage('/uploads/test.png',{relative:true})).toBe('/uploads/test.png');
    expect(()=>resolveUploadedImage('https://evil.test/file.png')).toThrow();
    expect(()=>resolveUploadedImage('/uploads/../secret.png')).toThrow();
    expect(()=>resolveUploadedImage('https://res.cloudinary.com/example/image/authenticated/diagram.png')).toThrow();
    expect(()=>resolveUploadedImage('https://res.cloudinary.com/example/image/private/diagram.png')).toThrow();
    expect(()=>resolveUploadedImage(hosted+'?__cld_token__=temporary')).toThrow();
    expect(()=>resolveUploadedImage('https://res.cloudinary.com/example/image/upload/s--sig--/diagram.png')).toThrow();
  });
  function CoverHarness({initial=''}) {
    const [value,setValue]=useState(initial);
    const [selected,setSelected]=useState(null);
    return <ArticleCoverField value={value} onChange={setValue} file={selected} onFileChange={setSelected}/>;
  }
  test('cover selection and removal never call the upload endpoint',async()=>{
    const close=vi.fn(),drawImage=vi.fn();
    vi.stubGlobal('createImageBitmap',vi.fn(async()=>({width:1200,height:600,close})));
    const context=vi.spyOn(HTMLCanvasElement.prototype,'getContext').mockReturnValue({drawImage});
    const originalCreate=URL.createObjectURL;
    const objectUrl=vi.fn(()=>{throw new Error('Preview must not construct a URL');});
    URL.createObjectURL=objectUrl;
    try {
      render(<CoverHarness initial={hosted}/>);
      fireEvent.change(screen.getByLabelText('Choose article cover file'),{target:{files:[file()]}});
      const preview=await screen.findByRole('img',{name:'Article cover preview'});
      await vi.waitFor(()=>expect(preview).toHaveAttribute('data-preview-ready','true'));
      expect(preview.tagName).toBe('CANVAS');
      expect(preview).not.toHaveAttribute('src');
      expect(drawImage).toHaveBeenCalledWith(expect.anything(),0,0,960,480);
      expect(close).toHaveBeenCalledOnce();
      expect(objectUrl).not.toHaveBeenCalled();
      expect(screen.getByRole('status')).toHaveTextContent('only when you save or publish');
      expect(apiClient.post).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole('button',{name:'Remove'}));
      expect(screen.getByLabelText('Cover image (optional)')).toHaveValue('');
      expect(screen.queryByRole('img',{name:'Article cover preview'})).not.toBeInTheDocument();
      expect(apiClient.post).not.toHaveBeenCalled();
    } finally {context.mockRestore();URL.createObjectURL=originalCreate;}
  });
  test('invalid selection preserves the previous cover and displays an error',async()=>{
    render(<CoverHarness initial={hosted}/>);
    fireEvent.change(screen.getByLabelText('Choose article cover file'),{target:{files:[new File(['bad'],'bad.svg',{type:'image/svg+xml'})]}});
    expect(await screen.findByRole('alert')).toHaveClass('cover-upload-feedback--error');
    expect(screen.getByRole('img',{name:'Article cover preview'})).toHaveAttribute('src',hosted);
    expect(apiClient.post).not.toHaveBeenCalled();
  });
  test('preparation compresses large static images without making a network request',async()=>{
    const close=vi.fn();
    vi.stubGlobal('createImageBitmap',vi.fn(async()=>({width:4000,height:2000,close})));
    const drawImage=vi.fn();
    const context=vi.spyOn(HTMLCanvasElement.prototype,'getContext').mockReturnValue({drawImage});
    const encode=vi.spyOn(HTMLCanvasElement.prototype,'toDataURL').mockImplementation(type=>type==='image/webp'?'data:image/webp;base64,AAAA':'data:image/png;base64,'+'A'.repeat(500));
    try {
      const data=await prepareImageData(new File(['a'.repeat(200)],'large.jpg',{type:'image/jpeg'}));
      expect(data).toBe('data:image/webp;base64,AAAA');
      expect(drawImage).toHaveBeenCalledWith(expect.anything(),0,0,1920,960);
      expect(close).toHaveBeenCalledOnce();
      expect(apiClient.post).not.toHaveBeenCalled();
    } finally {context.mockRestore();encode.mockRestore();}
  });
  test('shared avatar optimization crops without upscaling and submits the smaller payload',async()=>{
    const close=vi.fn();
    vi.stubGlobal('createImageBitmap',vi.fn(async()=>({width:1200,height:800,close})));
    const drawImage=vi.fn();
    const context=vi.spyOn(HTMLCanvasElement.prototype,'getContext').mockReturnValue({drawImage});
    const encode=vi.spyOn(HTMLCanvasElement.prototype,'toDataURL').mockReturnValue('data:image/webp;base64,AAAA');
    try {
      await uploadImage(new File(['a'.repeat(200)],'avatar.jpg',{type:'image/jpeg'}),{maxDimension:512,quality:0.82,cropSquare:true});
      expect(drawImage).toHaveBeenCalledWith(expect.anything(),200,0,800,800,0,0,512,512);
      expect(encode).toHaveBeenCalledWith('image/webp',0.82);
      expect(apiClient.post).toHaveBeenCalledWith('/uploads/image',{dataUrl:'data:image/webp;base64,AAAA'});
    } finally {context.mockRestore();encode.mockRestore();}
  });
  // Minimal container fixtures; the decoder itself is mocked in these tests.
  const pngContainer=animated=>new Uint8Array([
    137,80,78,71,13,10,26,10,
    ...(animated?[0,0,0,8,97,99,84,76,0,0,0,1,0,0,0,0,0,0,0,0]:[]),
    0,0,0,0,73,69,78,68,0,0,0,0,
  ]);
  const webpContainer=animated=>new Uint8Array([
    82,73,70,70,22,0,0,0,87,69,66,80,
    86,80,56,88,10,0,0,0,animated?2:0,0,0,0,0,0,0,0,0,0,
  ]);
  test.each([
    ['image/gif',new Uint8Array([71,73,70,56,57,97])],
    ['image/webp',webpContainer(true)],
    ['image/png',pngContainer(true)],
  ])('preserves animated %s',async(type,bytes)=>{
    const decode=vi.fn();
    vi.stubGlobal('createImageBitmap',decode);
    const data=await prepareImageData(new File([bytes],'animation',{type}));
    expect(data).toBe('data:'+type+';base64,'+btoa(String.fromCharCode(...bytes)));
    expect(decode).not.toHaveBeenCalled();
    expect(apiClient.post).not.toHaveBeenCalled();
  });
  test.each([['image/png',pngContainer(false)],['image/webp',webpContainer(false)]])('optimizes static %s when the result is smaller',async(type,bytes)=>{
    const close=vi.fn();
    vi.stubGlobal('createImageBitmap',vi.fn(async()=>({width:100,height:50,close})));
    const drawImage=vi.fn();
    const context=vi.spyOn(HTMLCanvasElement.prototype,'getContext').mockReturnValue({drawImage});
    const encode=vi.spyOn(HTMLCanvasElement.prototype,'toDataURL').mockReturnValue('data:image/webp;base64,AAAA');
    try {
      expect(await prepareImageData(new File([bytes],'static',{type}))).toBe('data:image/webp;base64,AAAA');
      expect(drawImage).toHaveBeenCalledWith(expect.anything(),0,0,100,50);
      expect(close).toHaveBeenCalledOnce();
    } finally {context.mockRestore();encode.mockRestore();}
  });
  test('retains a smaller original rather than sending a larger encoding',async()=>{
    vi.stubGlobal('createImageBitmap',vi.fn(async()=>({width:50,height:50,close:vi.fn()})));
    const context=vi.spyOn(HTMLCanvasElement.prototype,'getContext').mockReturnValue({drawImage:vi.fn()});
    const encode=vi.spyOn(HTMLCanvasElement.prototype,'toDataURL').mockReturnValue('data:image/webp;base64,'+'A'.repeat(500));
    try {
      expect(await prepareImageData(new File(['tiny'],'tiny.jpg',{type:'image/jpeg'}))).toBe('data:image/jpeg;base64,'+btoa('tiny'));
    } finally {context.mockRestore();encode.mockRestore();}
  });
  test('write mode renders all stored Markdown images, including after draft remount',()=>{
    const content='![First]('+hosted+')\n\n![Second]('+hosted+'?v=2)';
    const {unmount}=render(<MarkdownEditor value={content} onChange={vi.fn()}/>);
    expect(screen.getByRole('region',{name:'Live article preview'})).toBeVisible();
    expect(screen.getByRole('img',{name:'First'})).toHaveAttribute('src',hosted);
    expect(screen.getByRole('img',{name:'Second'})).toHaveAttribute('src',hosted+'?v=2');
    unmount();
    render(<MarkdownEditor value={content} onChange={vi.fn()}/>);
    expect(screen.getByRole('img',{name:'First'})).toBeVisible();
    fireEvent.click(screen.getByRole('tab',{name:'Preview'}));
    expect(screen.getByRole('img',{name:'Second'})).toBeVisible();
    expect(screen.queryByRole('region',{name:'Live article preview'})).not.toBeInTheDocument();
  });
  test('inline upload displays pending file, then the rendered image in Write mode',async()=>{
    let resolve;
    const uploader=vi.fn(()=>new Promise(done=>{resolve=done;}));
    function Harness(){const [value,setValue]=useState('');return <MarkdownEditor value={value} onChange={setValue} onImageUpload={uploader}/>;}
    render(<Harness/>);
    fireEvent.click(screen.getByRole('button',{name:'Upload image'}));
    fireEvent.change(screen.getByLabelText('Choose inline article image'),{target:{files:[file()]}});
    expect(await screen.findByRole('img',{name:'Selected inline image preview'})).toBeVisible();
    expect(screen.getByRole('textbox',{name:'Article content'})).toHaveValue('');
    await act(async()=>resolve(hosted));
    expect(await screen.findByRole('img',{name:'diagram'})).toHaveAttribute('src',hosted);
    expect(screen.getByRole('tab',{name:'Write'})).toHaveAttribute('aria-selected','true');
    expect(screen.getByRole('textbox',{name:'Article content'})).toHaveValue('![diagram]('+hosted+')');
    expect(screen.queryByRole('img',{name:'Selected inline image preview'})).not.toBeInTheDocument();
  });
  test('inline upload retains newer text typed while awaiting storage',async()=>{
    let resolve;
    const uploader=vi.fn(()=>new Promise(done=>{resolve=done;}));
    function Harness(){const [value,setValue]=useState('Original');return <MarkdownEditor value={value} onChange={setValue} onImageUpload={uploader}/>;}
    render(<Harness/>);
    fireEvent.click(screen.getByRole('button',{name:'Upload image'}));
    fireEvent.change(screen.getByLabelText('Choose inline article image'),{target:{files:[file()]}});
    const editor=screen.getByRole('textbox',{name:'Article content'});
    fireEvent.change(editor,{target:{value:'Original with new content'}});
    await act(async()=>resolve(hosted));
    expect(editor).toHaveValue('Original with new content![diagram]('+hosted+')');
  });
  test('cover banner can recover after a failed image and exposes edit action only to owner UI',()=>{
    const change=vi.fn();
    const {rerender}=render(<ProfileCover src={hosted} onEdit={change}/>);
    fireEvent.click(screen.getByRole('button',{name:'Change cover picture'}));expect(change).toHaveBeenCalledTimes(1);
    fireEvent.error(screen.getByRole('img',{name:'Profile cover picture'}));
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
    rerender(<ProfileCover src={hosted+'?v=2'}/>);
    expect(screen.getByRole('img',{name:'Profile cover picture'})).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });
});
