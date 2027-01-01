import { Navigate, Route, Routes } from "react-router-dom";
import { LaptopApp } from "./laptop/index.js";
import { PhoneApp } from "./phone/index.js";

export function AppRoutes() {
  return (
    <Routes>
      <Route path="/phone" element={<PhoneApp />} />
      <Route path="/laptop" element={<LaptopApp />} />
      <Route path="*" element={<Navigate to="/laptop" replace />} />
    </Routes>
  );
}
