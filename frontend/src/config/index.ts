import { QueryClient } from "@tanstack/react-query";

const queryClient = new QueryClient();

const API_BASE_URL = process.env.REACT_APP_API_URL || "http://localhost:8000";

export { queryClient, API_BASE_URL };
