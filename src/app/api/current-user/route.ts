import { currentUser } from "@clerk/nextjs/server";
import { withApiLogging } from "@/lib/api-route";

export const GET = withApiLogging("user.current", { message: "Could not load the current user." }, async (_request, log) => {
    log.setStage("load-user");
    const user = await currentUser();
    if (!user) {
        return Response.json({ data: {}, error: "User not logged in", success: false }, { status: 401 });
    }
    return Response.json({ data: user, message: "User fetched successfully", success: true });
});
