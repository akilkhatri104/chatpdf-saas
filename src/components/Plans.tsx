'use server'
import React from 'react'
import {
    Card,
    CardContent,
    CardFooter,
    CardHeader,
    CardTitle,
} from "@/components/ui/card"
import { Button } from './ui/button'
import { auth, } from '@clerk/nextjs/server'
import Link from 'next/link'
import { cn } from '@/lib/utils'

async function Plans() {
    const { userId } = await auth()
    const isAuth = !!userId



    return (
        <div className='flex items-center flex-col justify-between m-5'>
            <h1 className='text-2xl font-bold mt-3'>Plans</h1>
            <div className='flex items-center flex-col md:flex-row justify-between gap-4 mt-5 text-center'>
                <Card className='h-full'>
                    <CardHeader>
                        <CardTitle>Free</CardTitle>
                    </CardHeader>
                    <CardContent>
                        <ul>
                            <li>1 PDF per day</li>
                            <li>Lifetime</li>
                        </ul>
                    </CardContent>
                    <CardFooter className={cn('', {
                        'hidden': isAuth
                    })}>
                        <Link href='/sign-in'>
                            <Button className='mx-auto'>Start Now</Button></Link>
                    </CardFooter>
                </Card>
                <Card className=''>
                    <CardHeader>
                        <CardTitle>Pro</CardTitle>
                    </CardHeader>
                    <CardContent>
                        <ul>
                            <li>Unlimited PDF uploads</li>
                        </ul>
                    </CardContent>
                    <CardFooter>
                        <Link href={isAuth ? '/subscription' : '/sign-up?redirect_url=%2Fsubscription'}>
                            <Button className='mx-auto'>
                                Subscribe Now
                            </Button>
                        </Link>
                    </CardFooter>
                </Card>
            </div>
        </div>
    )
}

export default Plans
