import {afterEach} from "vitest";
import {cleanup,configure} from "@testing-library/react";

configure({asyncUtilTimeout:4000});
afterEach(()=>cleanup());
