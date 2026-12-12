import React,{useState} from 'react';
import {Camera} from 'lucide-react';
export default function ProfileCover({src,onEdit}){
  const [failed,setFailed]=useState('');
  return <div className="profile-cover-banner">
    {src&&failed!==src&&<img key={src} src={src} alt="Profile cover picture" decoding="async" onError={()=>setFailed(src)} referrerPolicy="no-referrer"/>}
    {src&&failed===src&&<span className="profile-cover-error" role="status">Cover image could not be displayed.</span>}
    {onEdit&&<button type="button" className="btn btn-secondary btn-sm profile-cover-edit" onClick={onEdit}><Camera size={16}/> Change cover picture</button>}
  </div>;
}
