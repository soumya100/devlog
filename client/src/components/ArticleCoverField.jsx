import React,{useId,useRef,useEffect,useState} from 'react';
import {Upload,Image,Trash2,Loader2,AlertCircle,Info} from 'lucide-react';
import ArticleImage from './ArticleImage';
import {validateImageFile,IMAGE_ACCEPT} from '../services/imageUpload';

export default function ArticleCoverField({value='',onChange,file=null,onFileChange,disabled=false,busy=false,error,submitError}){
  const id=useId(),input=useRef(null);
  const feedbackId=`${id}-upload-feedback`;
  const [preview,setPreview]=useState(null);
  const [selectionError,setSelectionError]=useState('');
  useEffect(()=>{
    if(!file){setPreview(null);return;}
    if(typeof URL.createObjectURL!=='function')return;
    // A browser-created object URL, never a user-supplied URL or raw reader result.
    const url=URL.createObjectURL(file);
    // Never retain a complete URL as preview state. The rendered scheme is
    // constant, so even an unexpected input cannot become a javascript: URL.
    if(!url.startsWith('blob:')){URL.revokeObjectURL(url);return;}
    setPreview({file,objectKey:url.slice(5)});
    return ()=>URL.revokeObjectURL(url);
  },[file]);
  const choose=event=>{
    const selected=event.target.files?.[0];
    event.target.value='';
    if(!selected||disabled||busy)return;
    try{
      validateImageFile(selected);
      onFileChange?.(selected);
      setSelectionError('');
    }catch(err){setSelectionError(err.message||'Invalid image');}
  };
  const changeUrl=event=>{
    onFileChange?.(null);
    onChange(event.target.value);
    setSelectionError('');
  };
  const remove=()=>{
    onFileChange?.(null);
    onChange('');
    setSelectionError('');
  };
  const failure=selectionError||submitError||error;
  const message=failure||(file?'Image selected. It will be compressed and uploaded only when you save or publish.':'');
  return <div className="form-group article-cover-field">
    <label className="form-label" htmlFor={id}>Cover image (optional)</label>
    <div className="cover-url-field"><Image size={16} aria-hidden="true"/><input id={id} className="form-input" type="url" value={file?'':value} maxLength={500} disabled={disabled||busy} onChange={changeUrl} placeholder="Paste a direct image URL"/></div>
    <div className="image-upload-actions">
      <input ref={input} type="file" accept={IMAGE_ACCEPT} aria-label="Choose article cover file" aria-describedby={message?feedbackId:undefined} hidden onChange={choose} disabled={disabled||busy}/>
      <button type="button" className="btn btn-secondary btn-sm" disabled={disabled||busy} onClick={()=>input.current?.click()}>{busy?<Loader2 className="editor-action-spinner" size={16}/>:<Upload size={16}/>} {busy?'Saving…':'Choose cover image'}</button>
      {(file||value)&&<button type="button" className="btn btn-secondary btn-sm" disabled={disabled||busy} onClick={remove}><Trash2 size={15}/> Remove</button>}
    </div>
    <small className="field-hint">JPEG, PNG, WebP or GIF · up to 5 MB · uploads on save</small>
    {message&&<div id={feedbackId} role={failure?'alert':'status'} className={`cover-upload-feedback ${failure?'cover-upload-feedback--error':'cover-upload-feedback--pending'}`}>
      <span className="cover-upload-feedback-icon" aria-hidden="true">{failure?<AlertCircle size={18}/>:<Info size={18}/>}</span>
      <div className="cover-upload-feedback-content"><strong>{failure?'Cover image error':'Ready to upload'}</strong><p>{message}</p></div>
    </div>}
    {file&&preview?.file===file?<span className="article-image-frame"><img className="cover-image-preview" src={'blob:'+preview.objectKey} alt="Article cover preview"/></span>:!file&&value&&!error&&<ArticleImage className="cover-image-preview" src={value} alt="Article cover preview" loading="eager"/>}
  </div>;
}
