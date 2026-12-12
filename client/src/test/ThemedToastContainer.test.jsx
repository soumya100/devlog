import React from 'react';
import { act, render, screen, fireEvent } from '@testing-library/react';
import { toast } from 'react-toastify';
import ThemedToastContainer, { ToastStatusIcon, ToastCloseButton } from '../components/ThemedToastContainer';
import { ThemeProvider, useTheme } from '../context/ThemeContext';

function Harness() {
  const { toggleTheme } = useTheme();
  return <><button onClick={toggleTheme}>Switch theme</button><ThemedToastContainer /></>;
}

describe('DevLog themed toast notifications', () => {
  beforeEach(() => {
    localStorage.setItem('devlog_theme', 'dark');
  });
  afterEach(() => {
    toast.dismiss();
    toast.clearWaitingQueue();
    localStorage.removeItem('devlog_theme');
    document.documentElement.removeAttribute('data-theme');
  });

  test.each(['success', 'error', 'warning', 'info', 'default'])('renders a decorative %s status icon', type => {
    const { container } = render(<ToastStatusIcon type={type} />);
    const icon = container.querySelector('.devlog-toast-icon');
    expect(icon).toHaveAttribute('aria-hidden', 'true');
    expect(icon.querySelector('svg')).toBeInTheDocument();
  });

  test('renders a loading indicator', () => {
    const { container } = render(<ToastStatusIcon isLoading type="default" />);
    expect(container.querySelector('.devlog-toast-icon--loading')).toBeInTheDocument();
  });

  test('close is keyboard accessible and does not bubble into toast click', () => {
    const close = vi.fn();
    const parent = vi.fn();
    render(<div onClick={parent}><ToastCloseButton closeToast={close} /></div>);
    const button = screen.getByRole('button', { name: 'Dismiss notification' });
    expect(button).toHaveAttribute('type', 'button');
    fireEvent.click(button);
    expect(close).toHaveBeenCalledOnce();
    expect(parent).not.toHaveBeenCalled();
  });

  test('existing toast API uses the themed container, semantic icon and close control', async () => {
    const { container } = render(<ThemeProvider><Harness /></ThemeProvider>);
    act(() => { toast.success('Article published', { autoClose: false }); });
    const message = await screen.findByText('Article published');
    expect(message.closest('.devlog-toast')).toHaveClass('Toastify__toast--success');
    expect(message.closest('.devlog-toast')).toHaveClass('Toastify__toast-theme--dark');
    expect(container.querySelector('.devlog-toast-container')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Dismiss notification' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Switch theme' }));
    expect(document.documentElement).toHaveAttribute('data-theme', 'light');
    // Existing notifications use CSS variables on the root, so even a toast
    // opened before the theme switch receives the new palette.
    act(() => { toast.error('Upload failed', { autoClose: false }); });
    const error = await screen.findByText('Upload failed');
    expect(error.closest('.devlog-toast')).toHaveClass('Toastify__toast-theme--light', 'Toastify__toast--error');
  });
});
