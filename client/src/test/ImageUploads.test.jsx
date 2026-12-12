import React,{useState} from 'react';
import {render,screen,fireEvent,act} from '@testing-library/react';
import ArticleCoverField from '../components/ArticleCoverField';
import MarkdownEditor from '../components/MarkdownEditor';
import ProfileCover from '../components/ProfileCover';
import {uploadImage,validateImageFile,resolveUploadedImage} from '../services/imageUpload';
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
    expect(await uploadImage(file())).toBe(hosted);
    expect(apiClient.post).toHaveBeenCalledWith('/uploads/image',{dataUrl:expect.stringMatching(/^data:image\/png;base64,/)});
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
  test('production cover upload rejects temporary storage and preserves the previous cover',async()=>{
    vi.stubEnv('PROD',true);
    apiClient.post.mockResolvedValueOnce({data:{url:'/uploads/temporary.png'}});
    const change=vi.fn();
    render(<ArticleCoverField value={hosted} onChange={change}/>);
    fireEvent.change(screen.getByLabelText('Choose article cover file'),{target:{files:[file()]}});
    expect(await screen.findByRole('alert')).toHaveTextContent('temporary upload URL');
    expect(change).not.toHaveBeenCalled();
    expect(screen.getByRole('img',{name:'Article cover preview'})).toHaveAttribute('src',hosted);
    expect(screen.queryByText('Cover uploaded. Save your article to keep it.')).not.toBeInTheDocument();
  });
  test('article cover previews a selected file while storage is pending',async()=>{
    let finish;
    apiClient.post.mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;}));
    const change=vi.fn();
    render(<ArticleCoverField onChange={change}/>);
    fireEvent.change(screen.getByLabelText('Choose article cover file'),{target:{files:[file()]}});
    const image=await screen.findByRole('img',{name:'Article cover preview'});
    expect(image.getAttribute('src')).toMatch(/^(blob:|data:image\/png)/);
    expect(change).not.toHaveBeenCalled();
    await screen.findByRole('button',{name:'Uploading…'});
    // The file reader and API upload run independently from the local preview.
    await vi.waitFor(()=>expect(finish).toBeTypeOf('function'));
    await act(async()=>finish({data:{url:hosted}}));
    expect(change).toHaveBeenCalledWith(hosted);
  });
  test('cover field preserves URL entry, uploads, previews and removes a cover',async()=>{
    function Harness(){const [value,setValue]=useState('');return <ArticleCoverField value={value} onChange={setValue}/>;}
    render(<Harness/>);
    fireEvent.change(screen.getByLabelText('Cover image (optional)'),{target:{value:'https://example.test/old.png'}});
    expect(screen.getByRole('img',{name:'Article cover preview'})).toHaveAttribute('src','https://example.test/old.png');
    fireEvent.change(screen.getByLabelText('Choose article cover file'),{target:{files:[file()]}});
    await screen.findByText('Cover uploaded. Save your article to keep it.');
    expect(screen.getByRole('status')).toHaveClass('cover-upload-feedback--success');
    expect(screen.getByRole('img',{name:'Article cover preview'})).toHaveAttribute('src',hosted);
    fireEvent.click(screen.getByRole('button',{name:'Remove'}));
    expect(screen.getByLabelText('Cover image (optional)')).toHaveValue('');
  });
  test('failed cover upload leaves previous image unchanged',async()=>{
    apiClient.post.mockRejectedValueOnce(new Error('Storage unavailable'));
    render(<ArticleCoverField value="https://example.test/old.png" onChange={vi.fn()}/>);
    fireEvent.change(screen.getByLabelText('Choose article cover file'),{target:{files:[file()]}});
    const alert=await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Upload failed');
    expect(alert).toHaveTextContent('Storage unavailable');
    expect(alert).toHaveClass('cover-upload-feedback--error');
    expect(alert.querySelector('svg')).toBeInTheDocument();
    expect(screen.getByLabelText('Choose article cover file')).toHaveAttribute('aria-describedby',alert.id);
    expect(screen.getByRole('img',{name:'Article cover preview'})).toHaveAttribute('src','https://example.test/old.png');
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
