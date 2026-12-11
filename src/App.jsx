/**
 * App 主入口 — 路由設定
 * 版本: v7.2
 * 日期: 2026-12-11
 * 檔案: src/App.jsx
 *
 * v7.2：加入 /leave-admin 特休管理（全員）
 * v7.1：加入 /leave 特休紀錄
 * v7.0：加入 /monitor 路由（IframePage，嵌入 station-check + website-monitor）
 * v6.0：加入 /repair-orders 送修單頁面
 * v5.0：加入 /maintenance 維護記錄頁面
 * v4.0：加入 /admin/users 使用者管理頁面
 * v3.0：加入 AuthProvider + Login 路由 + ProtectedRoute
 * v2.0：首頁改為 WorkDashboard
 */

import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom'
import { Toaster } from 'react-hot-toast'
import { AuthProvider } from './contexts/AuthContext'
import ProtectedRoute from './components/ProtectedRoute'
import Layout from './components/Layout'
import Login from './pages/Login'
import WorkDashboard from './pages/WorkDashboard'
import ClientList from './pages/ClientList'
import DeviceList from './pages/DeviceList'
import UserManagement from './pages/UserManagement'
import MaintenanceList from './pages/MaintenanceList'
import AdHocMaintenanceList from './pages/AdHocMaintenanceList'
import RepairOrderList from './pages/RepairOrderList'
import IframePage from './pages/IframePage'
import MonthlyReport from './pages/MonthlyReport'
import VoiceCapture from './pages/VoiceCapture'
import ProjectTimeline from './pages/ProjectTimeline'
import LeaveRecords from './pages/LeaveRecords'
import LeaveAdmin from './pages/LeaveAdmin'

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <Toaster
          position="top-right"
          toastOptions={{
            duration: 2500,
            style: { fontSize: '14px' },
          }}
        />
        <Routes>
          {/* 登入頁（不受 ProtectedRoute 保護） */}
          <Route path="/login" element={<Login />} />

          {/* 受保護路由（需登入） */}
          <Route element={<ProtectedRoute />}>
            <Route element={<Layout />}>
              <Route path="/" element={<WorkDashboard />} />
              <Route path="/project-timeline" element={<ProjectTimeline />} />
              <Route path="/clients" element={<ClientList />} />
              <Route path="/devices" element={<DeviceList />} />
              <Route path="/maintenance" element={<MaintenanceList />} />
              <Route path="/maintenance-adhoc" element={<AdHocMaintenanceList />} />
              <Route path="/repair-orders" element={<RepairOrderList />} />
              <Route path="/admin/users" element={<UserManagement />} />
              {/* 監控中心 — iframe 嵌入 */}
              <Route path="/monitor" element={<IframePage />} />
              {/* 月報表匯出 (公差單/加班表) */}
              <Route path="/monthly-report" element={<MonthlyReport />} />
              <Route path="/leave" element={<LeaveRecords />} />
              <Route path="/leave-admin" element={<LeaveAdmin />} />
              <Route path="/voice" element={<VoiceCapture />} />
              {/* 舊路由重導 */}
              <Route path="/kanban" element={<Navigate to="/" replace />} />
              <Route path="/daily-log" element={<Navigate to="/" replace />} />
              <Route path="/tasks" element={<Navigate to="/" replace />} />
              <Route path="/dashboard" element={<Navigate to="/" replace />} />
            </Route>
          </Route>

          {/* 其他路由 → 首頁 */}
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </AuthProvider>
    </BrowserRouter>
  )
}
