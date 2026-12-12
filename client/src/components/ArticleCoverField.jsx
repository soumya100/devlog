import React,{useId,useRef,useState,useEffect} from 'react';
import {Upload,Image,Trash2,Loader2,AlertCircle,CheckCircle} from 'lucide-react';
import ArticleImage from './ArticleImage';
import { useLocalImagePreview } from '../hooks/useLocalImagePreview';
import {uploadImage,IMAGE_ACCEPT} from '../services/imageUpload';
export default function ArticleCoverField({value='',onChange,onBusyChange,disabled=false,error}){
  const id=useId(),input=useRef(null),pending=useRef(false),alive=useRef(true),latest=useRef(value);
  latest.current=value;
  const feedbackId=`${id}-upload-feedback`;
  const localPreview=useLocalImagePreview();
  const [busy,setBusy]=useState(false),[message,setMessage]=useState(''),[failed,setFailed]=useState(false);
  useEffect(()=>{alive.current=true;return()=>{alive.current=false;};},[]);
  const choose=async event=>{
    const file=event.target.files?.[0];event.target.value='';
    if(!file||pending.current||disabled)return;
    const before=latest.current;
    pending.current=true;setBusy(true);onBusyChange?.(true);setFailed(false);setMessage('');
    try{
      localPreview.choose(file);
      const url=await uploadImage(file);
      if(!alive.current)return;
      if(latest.current!==before){setFailed(true);setMessage('Cover changed during upload. Choose the file again to replace it.');return;}
      onChange(url);setMessage('Cover uploaded. Save your article to keep it.');
    }catch(error){if(alive.current){setFailed(true);setMessage(error.message||'Image upload failed. Try again.');}}
    finally{pending.current=false;if(alive.current){localPreview.clear();setBusy(false);onBusyChange?.(false);}}
  };
  return <div className="form-group article-cover-field">
    <label className="form-label" htmlFor={id}>Cover image (optional)</label>
    <div className="cover-url-field"><Image size={16} aria-hidden="true"/><input id={id} className="form-input" type="url" value={value} maxLength={500} disabled={disabled||busy} onChange={event=>{onChange(event.target.value);setMessage('');setFailed(false);}} placeholder="Paste a direct image URL"/></div>
    <div className="image-upload-actions">
      <input ref={input} type="file" accept={IMAGE_ACCEPT} aria-label="Choose article cover file" aria-describedby={message?feedbackId:undefined} hidden onChange={choose} disabled={disabled||busy}/>
      <button type="button" className="btn btn-secondary btn-sm" disabled={disabled||busy} onClick={()=>input.current?.click()}>{busy?<Loader2 className="editor-action-spinner" size={16}/>:<Upload size={16}/>} {busy?'Uploading…':'Upload cover image'}</button>
      {value&&<button type="button" className="btn btn-secondary btn-sm" disabled={disabled||busy} onClick={()=>{onChange('');setMessage('');setFailed(false);}}><Trash2 size={15}/> Remove</button>}
    </div>
    <small className="field-hint">JPEG, PNG, WebP or GIF · up to 5 MB</small>
    {message&&<div id={feedbackId} role={failed?'alert':'status'} className={`cover-upload-feedback ${failed?'cover-upload-feedback--error':'cover-upload-feedback--success'}`}>
      <span className="cover-upload-feedback-icon" aria-hidden="true">{failed?<AlertCircle size={18}/>:<CheckCircle size={18}/>}</span>
      <div className="cover-upload-feedback-content">
        <strong>{failed?'Upload failed':'Cover image ready'}</strong>
        <p>{message}</p>
      </div>
    </div>}
    {error&&<div className="cover-upload-feedback cover-upload-feedback--error" role="alert">
      <span className="cover-upload-feedback-icon" aria-hidden="true"><AlertCircle size={18}/></span>
      <div className="cover-upload-feedback-content"><strong>Invalid cover image</strong><p>{error}</p></div>
    </div>}
    {localPreview.src ? <span className="article-image-frame"><img className="cover-image-preview" src={localPreview.src} alt="Article cover preview"/></span> : value&&!error&&<ArticleImage className="cover-image-preview" src={value} alt="Article cover preview" loading="eager"/>}
  </div>;
}
