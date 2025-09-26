import {Request,Response,NextFunction} from 'express'
import { AuthService } from '../services/auth.service'


export interface AuthenticatedRequest extends Request{
    user: any
}

const auth = new AuthService();

export const authMiddleware = async(req:Request,res:Response,next:NextFunction)=>{
    try{
        const header = req.headers['authorization']
        const token = header && header.split(' ')[1];
        if(!token){
            return res.status(401).json({message:'No token provided'});
        }
        const user = await auth.validateToken(token);
        if(!user){
            return res.status(401).json({message:'Invalid token'});
        }
        (req as AuthenticatedRequest).user = user;
        next();
    }catch(error){
        console.error('Auth Middleware Error:',error);
        return res.status(500).json({message:'Internal server error'});
    }
}

export const requirePermission = (action: string) => {
    return async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
        try {
            if (!req.user) {
                return res.status(401).json({
                    success: false,
                    error: 'Authentication required'
                });
            }

            const hasPermission = await auth.validatePermission(
                req.user, 
                action
            );

            if (!hasPermission) {
                return res.status(403).json({
                    success: false,
                    error: 'Insufficient permissions',
                    required: action,
                    userRole: req.user.role.role
                });
            }

            next();
        } catch (error) {
            console.error('Permission check error:', error);
            res.status(403).json({
                success: false,
                error: 'Permission validation failed'
            });
        }
    };
};