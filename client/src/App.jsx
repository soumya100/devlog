import React, { lazy, Suspense } from 'react';
import { BrowserRouter, Routes, Route, Link } from 'react-router-dom';
import { QueryClientProvider } from '@tanstack/react-query';
import ThemedToastContainer from './components/ThemedToastContainer';

import queryClient from './api/queryClient';
import { ThemeProvider } from './context/ThemeContext';
import { AuthProvider } from './context/AuthContext';
import { SocketProvider } from './context/SocketContext';
import Navbar from './components/Navbar';
import Footer from './components/Footer';
import SEO, { RouteSEO } from './components/SEO';
import { PageLoader } from './components/SkeletonLoader';
import ErrorBoundary from './components/ErrorBoundary';

// Lazy-loaded Public Pages
const Home = lazy(() => import('./pages/Home'));
const Community = lazy(() => import('./pages/Community'));
const Newsletter = lazy(() => import('./pages/Newsletter'));
const ImportExport = lazy(() => import('./pages/ImportExport'));
const ContentLibrary = lazy(() => import('./pages/ContentLibrary'));
const PublicContentGroup = lazy(() => import('./pages/PublicContentGroup'));
const Mentions = lazy(() => import('./pages/Mentions'));
const AuthorAnalytics = lazy(() => import('./pages/AuthorAnalytics'));
const PostDetails = lazy(() => import('./pages/PostDetails'));
const Login = lazy(() => import('./pages/Login'));
const Register = lazy(() => import('./pages/Register'));
const ForgotPassword = lazy(() => import('./pages/ForgotPassword'));
const ResetPassword = lazy(() => import('./pages/ResetPassword'));
const OAuthCallback = lazy(() => import('./pages/OAuthCallback'));

// Lazy-loaded Authenticated User Pages
const CreateEditPost = lazy(() => import('./pages/CreateEditPost'));
const Profile = lazy(() => import('./pages/Profile'));
const PublicProfile = lazy(() => import('./pages/PublicProfile'));
const SavedPosts = lazy(() => import('./pages/SavedPosts'));
const ReaderDashboard = lazy(() => import('./pages/ReaderDashboard'));
const Drafts = lazy(() => import('./pages/Drafts'));
const DraftEditor = lazy(() => import('./pages/DraftEditor'));

// Lazy-loaded Admin Pages
const AdminLayout = lazy(() => import('./pages/admin/AdminLayout'));
const AdminDashboard = lazy(() => import('./pages/admin/AdminDashboard'));
const UserManagement = lazy(() => import('./pages/admin/UserManagement'));
const PostManagement = lazy(() => import('./pages/admin/PostManagement'));
const CommentManagement = lazy(() => import('./pages/admin/CommentManagement'));
const ActivityLogs = lazy(() => import('./pages/admin/ActivityLogs'));
const ModerationQueue = lazy(() => import('./pages/admin/ModerationQueue'));
const NewsletterCampaign = lazy(() => import('./pages/admin/NewsletterCampaign'));

// Route Guards
import ProtectedRoute from './routes/ProtectedRoute';
import AdminRoute from './routes/AdminRoute';

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <AuthProvider>
          <SocketProvider>
            <BrowserRouter>
              <RouteSEO />
              <ErrorBoundary>
              <div style={{ display: 'flex', flexDirection: 'column', minHeight: '100vh' }}>
                <Navbar />
                <ThemedToastContainer />

                <main id="main-content" style={{ flex: 1 }}>
                  <ErrorBoundary>
                  <Suspense fallback={<PageLoader />}>
                    <Routes>
                      {/* Public Routes */}
                      <Route path="/" element={<Home />} />
                      <Route path="/community" element={<Community />} />
                      <Route path="/users/:username" element={<PublicProfile />} />
                      <Route path="/newsletter" element={<Newsletter />} />
                      <Route path="/newsletter/confirm" element={<Newsletter />} />
                      <Route path="/newsletter/unsubscribe" element={<Newsletter />} />
                      <Route path="/posts/:id" element={<PostDetails />} />
                      <Route path="/login" element={<Login />} />
                      <Route path="/register" element={<Register />} />
                      <Route path="/forgot-password" element={<ForgotPassword />} />
                      <Route path="/reset-password" element={<ResetPassword />} />
                      <Route path="/reset-password/:token" element={<ResetPassword />} />
                      <Route path="/oauth/callback" element={<OAuthCallback />} />

                      {/* Authenticated User Routes */}
                      <Route path="/posts/new" element={<ProtectedRoute><DraftEditor /></ProtectedRoute>} />
                      <Route
                        path="/posts/:id/edit"
                        element={
                          <ProtectedRoute>
                            <CreateEditPost />
                          </ProtectedRoute>
                        }
                      />
                      <Route path="/drafts" element={<ProtectedRoute><Drafts /></ProtectedRoute>} />
                      <Route path="/drafts/new" element={<ProtectedRoute><DraftEditor /></ProtectedRoute>} />
                      <Route path="/drafts/:id/edit" element={<ProtectedRoute><DraftEditor /></ProtectedRoute>} />
                      <Route path="/reader" element={<ProtectedRoute><ReaderDashboard /></ProtectedRoute>} />
                      <Route path="/analytics" element={<ProtectedRoute><AuthorAnalytics /></ProtectedRoute>} />
                      <Route path="/import-export" element={<ProtectedRoute><ImportExport /></ProtectedRoute>} />
                      <Route path="/library" element={<ProtectedRoute><ContentLibrary /></ProtectedRoute>} />
                      <Route path="/collections/:id" element={<PublicContentGroup />} />
                      <Route path="/mentions" element={<ProtectedRoute><Mentions /></ProtectedRoute>} />
                      <Route
                        path="/saved"
                        element={
                          <ProtectedRoute>
                            <SavedPosts />
                          </ProtectedRoute>
                        }
                      />
                      <Route
                        path="/profile"
                        element={
                          <ProtectedRoute>
                            <Profile />
                          </ProtectedRoute>
                        }
                      />

                      {/* Admin Protected Routes */}
                      <Route
                        path="/admin"
                        element={
                          <AdminRoute>
                            <AdminLayout />
                          </AdminRoute>
                        }
                      >
                        <Route index element={<AdminDashboard />} />
                        <Route path="users" element={<UserManagement />} />
                        <Route path="posts" element={<PostManagement />} />
                        <Route path="comments" element={<CommentManagement />} />
                        <Route path="activity" element={<ActivityLogs />} />
                        <Route path="reports" element={<ModerationQueue />} />
                        <Route path="newsletter" element={<NewsletterCampaign />} />
                      </Route>

                      {/* 404 Fallback */}
                      <Route path="*" element={<section className="container-narrow" style={{ paddingBlock: '4rem' }}><SEO title="Page not found" noIndex /><h1>Page not found</h1><p>This page does not exist or has moved.</p><Link to="/">Explore articles</Link></section>} />
                    </Routes>
                  </Suspense>
                  </ErrorBoundary>
                </main>

                <Footer />
              </div>
              </ErrorBoundary>
            </BrowserRouter>
          </SocketProvider>
        </AuthProvider>
      </ThemeProvider>
    </QueryClientProvider>
  );
}

export default App;
