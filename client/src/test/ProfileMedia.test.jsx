import React from 'react';
import {render,screen,fireEvent,waitFor} from '@testing-library/react';
import EditProfileModal from '../components/EditProfileModal';
import {prepareImageData,uploadImage} from '../services/imageUpload';
vi.mock('../services/imageUpload',()=>({prepareImageData:vi.fn(),uploadImage:vi.fn(),validateImageFile:vi.fn(),IMAGE_ACCEPT:'image/jpeg,image/png,image/webp,image/gif'}));
const avatar='https://lh3.googleusercontent.com/a/fixture=s96-c';
const data='data:image/png;base64,AAAA';
const user={_id:'fixture',username:'google_user',avatar,bio:'Original bio',coverPhoto:''};
const file=()=>new File(['fixture'],'photo.png',{type:'image/png'});
describe('Deferred profile media',()=>{
  beforeEach(()=>{prepareImageData.mockReset();prepareImageData.mockResolvedValue(data);uploadImage.mockReset();});
  test('selects both images locally and submits together only on Save Profile',async()=>{
    const save=vi.fn().mockResolvedValue(user),close=vi.fn();
    render(<EditProfileModal isOpen currentUser={user} onClose={close} onSave={save}/>);
    fireEvent.click(screen.getByRole('button',{name:'Upload Photo'}));
    fireEvent.change(screen.getByLabelText('Choose profile avatar file'),{target:{files:[file()]}});
    fireEvent.change(screen.getByLabelText('Choose profile cover picture'),{target:{files:[file()]}});
    await waitFor(()=>expect(screen.getByRole('img',{name:'Profile cover picture'}).getAttribute('src')).toMatch(/^(blob:|data:image\/png)/));
    expect(prepareImageData).not.toHaveBeenCalled();expect(uploadImage).not.toHaveBeenCalled();expect(save).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button',{name:'Save Profile'}));
    await waitFor(()=>expect(save).toHaveBeenCalledWith(expect.objectContaining({avatarDataUrl:data,coverPhotoDataUrl:data,bio:'Original bio'})));
    expect(prepareImageData).toHaveBeenCalledWith(expect.any(File),{maxDimension:512,quality:0.82,cropSquare:true});
    expect(prepareImageData).toHaveBeenCalledWith(expect.any(File),{maxDimension:1600,quality:0.84});
    expect(uploadImage).not.toHaveBeenCalled();
    await waitFor(()=>expect(close).toHaveBeenCalled());
  });
  test('removing an unsaved cover makes no upload or profile request',async()=>{
    const save=vi.fn();
    render(<EditProfileModal isOpen currentUser={user} onClose={vi.fn()} onSave={save}/>);
    fireEvent.change(screen.getByLabelText('Choose profile cover picture'),{target:{files:[file()]}});
    fireEvent.click(screen.getByRole('button',{name:'Remove cover'}));
    expect(prepareImageData).not.toHaveBeenCalled();expect(save).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button',{name:'Save Profile'}));
    await waitFor(()=>expect(save).toHaveBeenCalled());
    expect(save.mock.calls[0][0]).not.toHaveProperty('coverPhotoDataUrl');
    expect(save.mock.calls[0][0]).not.toHaveProperty('avatar');
  });
  test('failed save retains selection for retry',async()=>{
    const save=vi.fn().mockRejectedValueOnce(new Error('Profile save failed')).mockResolvedValue(user),close=vi.fn();
    render(<EditProfileModal isOpen currentUser={user} onClose={close} onSave={save}/>);
    fireEvent.change(screen.getByLabelText('Choose profile cover picture'),{target:{files:[file()]}});
    fireEvent.click(screen.getByRole('button',{name:'Save Profile'}));
    expect(await screen.findByRole('alert')).toHaveTextContent('Profile save failed');
    expect(close).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button',{name:'Save Profile'}));
    await waitFor(()=>expect(save).toHaveBeenCalledTimes(2));
    expect(save.mock.calls[1][0].coverPhotoDataUrl).toBe(data);
  });
});
