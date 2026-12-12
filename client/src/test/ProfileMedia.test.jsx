import React,{useState} from 'react';
import {render,screen,fireEvent,act} from '@testing-library/react';
import EditProfileModal from '../components/EditProfileModal';
import {uploadImage} from '../services/imageUpload';
vi.mock('../services/imageUpload',()=>({uploadImage:vi.fn(),IMAGE_ACCEPT:'image/jpeg,image/png,image/webp,image/gif',resolveUploadedImage:vi.fn()}));
const avatar='https://lh3.googleusercontent.com/a/fixture=s96-c';
const banner='https://res.cloudinary.com/example/image/upload/banner.png';
const file=()=>new File(['fixture'],'banner.png',{type:'image/png'});
describe('Profile media persistence',()=>{
  beforeEach(()=>{uploadImage.mockReset();uploadImage.mockResolvedValue(banner);});
  test('avatar upload uses the shared square-crop compression profile',async()=>{
    const save=vi.fn();
    render(<EditProfileModal isOpen currentUser={{_id:'fixture',username:'google_user',avatar}} onClose={vi.fn()} onSave={save} onSaveMedia={vi.fn()}/>);
    fireEvent.click(screen.getByRole('button',{name:'Upload Photo'}));
    fireEvent.change(screen.getByLabelText('Choose profile avatar file'),{target:{files:[file()]}});
    await vi.waitFor(()=>expect(uploadImage).toHaveBeenCalledWith(expect.any(File),{relative:true,maxDimension:512,quality:0.82,cropSquare:true}));
    await vi.waitFor(()=>expect(screen.getByRole('img',{name:'google_user'})).toHaveAttribute('src',banner));
    expect(save).not.toHaveBeenCalled();
  });
  test('selected cover is previewed before upload finishes without changing the profile',async()=>{
    let finish;
    uploadImage.mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;}));
    const save=vi.fn(async patch=>patch);
    render(<EditProfileModal isOpen currentUser={{_id:'fixture',username:'google_user',avatar}} onClose={vi.fn()} onSave={vi.fn()} onSaveMedia={save}/>);
    fireEvent.change(screen.getByLabelText('Choose profile cover picture'),{target:{files:[file()]}});
    const image=await screen.findByRole('img',{name:'Profile cover picture'});
    expect(image.getAttribute('src')).toMatch(/^(blob:|data:image\/png)/);
    expect(save).not.toHaveBeenCalled();
    await act(async()=>finish(banner));
    expect(await screen.findByText('Cover picture saved.')).toBeInTheDocument();
    expect(screen.getByRole('img',{name:'Profile cover picture'})).toHaveAttribute('src',banner);
  });
  test('cover upload saves only the cover, retains OAuth avatar and unsaved bio',async()=>{
    const save=vi.fn(),close=vi.fn(),media=vi.fn();
    function Harness(){
      const [user,setUser]=useState({_id:'fixture',username:'google_user',avatar,bio:'Original bio',coverPhoto:''});
      return <EditProfileModal isOpen currentUser={user} onClose={close} onSave={save} onSaveMedia={async patch=>{media(patch);const next={...user,...patch};setUser(next);return next;}}/>;
    }
    render(<Harness/>);
    const bio=screen.getByLabelText('Bio / About Yourself');
    fireEvent.change(bio,{target:{value:'Unsaved bio edit'}});
    fireEvent.change(screen.getByLabelText('Choose profile cover picture'),{target:{files:[file()]}});
    expect(await screen.findByText('Cover picture saved.')).toBeInTheDocument();
    expect(media).toHaveBeenCalledWith({coverPhoto:banner});
    expect(uploadImage).toHaveBeenCalledWith(expect.any(File),{relative:true,maxDimension:1600,quality:0.84});
    expect(screen.getByRole('img',{name:'Profile cover picture'})).toHaveAttribute('src',banner);
    expect(screen.getByRole('img',{name:'google_user'})).toHaveAttribute('src',avatar);
    expect(bio).toHaveValue('Unsaved bio edit');
    expect(close).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button',{name:'Save Profile'}));
    expect(save).toHaveBeenCalledWith(expect.objectContaining({bio:'Unsaved bio edit'}));
    expect(save.mock.calls[0][0]).not.toHaveProperty('avatar');
    expect(save.mock.calls[0][0]).not.toHaveProperty('coverPhoto');
  });
  test('failed cover save leaves previous cover and avatar intact and shows error',async()=>{
    const previous='https://res.cloudinary.com/example/image/upload/previous.png';
    render(<EditProfileModal isOpen currentUser={{_id:'fixture',username:'google_user',avatar,coverPhoto:previous}} onClose={vi.fn()} onSave={vi.fn()} onSaveMedia={vi.fn().mockRejectedValue(new Error('Profile save failed'))}/>);
    fireEvent.change(screen.getByLabelText('Choose profile cover picture'),{target:{files:[file()]}});
    expect(await screen.findByRole('alert')).toHaveTextContent('Profile save failed');
    expect(screen.getByRole('img',{name:'Profile cover picture'})).toHaveAttribute('src',previous);
    expect(screen.getByRole('img',{name:'google_user'})).toHaveAttribute('src',avatar);
  });
});
